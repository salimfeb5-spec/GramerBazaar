import { Prisma } from "@prisma/client";
import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { notifyAdmins } from "@/lib/return-workflow";
import { payoutMethodLabels, resolvePayoutRoute } from "@/lib/payout-routing";
import { classifyPayoutItemStatus, createPayPalPayout, getPayPalPayoutBatch, PayPalApiError, type PayPalPayoutItem } from "@/lib/paypal";
import { noActivePayPalDispute } from "@/lib/payment-dispute-filters";
import { getPayoutSettings, holdCutoff, logPayout, pastHoldPeriod } from "@/lib/payout-management";
import { MARKET_CURRENCY } from "@/lib/market";

const terminalCaseStatuses = ["RETURN_REJECTED", "REPLACEMENT_REJECTED", "RETURN_CLOSED", "REPLACEMENT_CLOSED", "REFUNDED"] as const;
const unresolvedDisputeStatuses = ["OPEN", "MANUAL_REVIEW", "UNDER_REVIEW", "REFUND_APPROVED", "CARRIER_LOSS"] as const;
const activeChargeDisputeStatuses = ["needs_response", "under_review", "warning_needs_response", "warning_under_review"] as const;
const pendingRefundStatuses = ["requested", "pending", "processing", "requires_action"] as const;
const returnWindowMs = 7 * 24 * 60 * 60 * 1000;

/** Orders whose payouts may be released now. `cutoff` = end of the admin "Payout Hold Days" period. */
function payoutEligibleOrder(now: Date, cutoff: Date): Prisma.OrderWhereInput {
  return {
    ...pastHoldPeriod(cutoff),
    status: "PAYOUT_READY",
    paymentStatus: "PAID",
    returnWindowEndsAt: { lte: now },
    deliveryDisputes: {
      none: {
        OR: [
          { status: { in: [...unresolvedDisputeStatuses] } },
          { refundRecord: { is: { status: { in: [...pendingRefundStatuses] } } } }
        ]
      }
    },
    stripeDisputes: { none: { status: { in: [...activeChargeDisputeStatuses] } } },
    paypalDisputes: noActivePayPalDispute,
    returnCases: {
      none: {
        OR: [
          { status: { notIn: [...terminalCaseStatuses] } },
          { refunds: { some: { status: { in: [...pendingRefundStatuses] } } } }
        ]
      }
    }
  };
}

function plusMilliseconds(date: Date, milliseconds: number) {
  return new Date(date.getTime() + milliseconds);
}

async function notifyVendorsForOrder(orderId: string, title: string, body: string) {
  const vendors = await prisma.orderItem.findMany({
    where: { orderId, vendorId: { not: null } },
    select: { vendor: { select: { userId: true } } },
    distinct: ["vendorId"]
  });
  const userIds = [...new Set(vendors.flatMap(({ vendor }) => vendor ? [vendor.userId] : []))];
  if (userIds.length) {
    await prisma.notification.createMany({ data: userIds.map((userId) => ({ userId, title, message: body })) });
  }
}

async function acceptDelivery(orderId: string, orderNumber: string, customerId: string, acceptedAt: Date) {
  const endsAt = plusMilliseconds(acceptedAt, returnWindowMs);
  const updated = await prisma.order.updateMany({
    where: {
      id: orderId,
      status: "DELIVERY_PENDING_CONFIRMATION",
      deliveryDisputes: { none: { status: { in: [...unresolvedDisputeStatuses] } } },
      stripeDisputes: { none: { status: { in: [...activeChargeDisputeStatuses] } } },
      paypalDisputes: noActivePayPalDispute
    },
    data: {
      status: "RETURN_WINDOW_ACTIVE",
      deliveryAcceptedAt: acceptedAt,
      returnWindowEndsAt: endsAt
    }
  });
  if (updated.count !== 1) return false;
  await prisma.notification.create({
    data: {
      userId: customerId,
      title: "Return window started",
      message: `Delivery for order ${orderNumber} was accepted. You can request a return or replacement until ${endsAt.toLocaleString()}.`
    }
  });
  await notifyVendorsForOrder(orderId, "Delivery accepted", `Delivery was accepted for order ${orderNumber}. The seven-day return window is now active.`);
  return true;
}

/** Readable Stripe transfer failure; explains an empty platform balance for PayPal/Venmo-paid orders. */
function stripeTransferFailure(error: unknown, fundedFromBalance: boolean) {
  const message = error instanceof Error ? error.message : "Stripe transfer failed.";
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
  const hint = code === "balance_insufficient" || /insufficient/i.test(message)
    ? fundedFromBalance
      ? " The customer paid outside Stripe (PayPal/Venmo/Pay Later), so this transfer is funded from the GramerBazaar Stripe balance: add funds to Stripe (Balance → Add to balance) or wait for card payments to settle, then retry."
      : " Wait for the charge to settle in Stripe, then retry."
    : "";
  return `${message}${hint}`.slice(0, 1000);
}

async function releaseVendorPayout(stripe: Stripe, approvedByUserId: string | null, cutoff: Date, order: {
  id: string;
  orderNumber: string;
  stripePaymentIntentId: string | null;
  currency: string;
  payouts: Array<{
    id: string;
    vendorId: string;
    amount: Prisma.Decimal;
    status: string;
    stripeTransferId: string | null;
    vendor: { stripeAccountId: string | null; userId: string };
  }>;
}) {
  // Stripe-paid orders fund the transfer from their own charge (source_transaction). Orders paid
  // through PayPal/Venmo (or cash) were collected outside Stripe, so the transfer is funded from the
  // marketplace's available Stripe balance instead.
  let chargeId: string | undefined;
  if (order.stripePaymentIntentId) {
    const paymentIntent = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId, { expand: ["latest_charge"] });
    const charge = paymentIntent.latest_charge;
    chargeId = typeof charge === "string" ? charge : charge?.id;
    if (!chargeId) throw new Error(`Order ${order.orderNumber} has no Stripe charge available for vendor transfers.`);
  }

  for (const payout of order.payouts) {
    if (!["READY", "FAILED"].includes(payout.status)) continue;
    const cents = Math.round(Number(payout.amount) * 100);
    if (cents <= 0) {
      await prisma.vendorPayout.update({ where: { id: payout.id }, data: { status: "NO_PAYOUT_DUE" } });
      continue;
    }
    if (!payout.vendor.stripeAccountId) {
      const newlyFailed = await prisma.vendorPayout.updateMany({
        where: { id: payout.id, status: "READY" },
        data: { status: "FAILED", transferStatus: "FAILED", failureReason: "Vendor Stripe Connect account is unavailable." }
      });
      if (newlyFailed.count === 1) {
        await prisma.notification.create({
          data: { userId: payout.vendor.userId, title: "Payout failed", message: `Payout for order ${order.orderNumber} is held because your Stripe Connect account is unavailable.` }
        });
        await notifyAdmins("Vendor payout failed", `The Stripe Connect account is unavailable for payout on order ${order.orderNumber}.`);
      }
      continue;
    }

    let attemptId: string | null = null;
    try {
      const attempt = await prisma.$transaction(async (transaction) => {
        const current = await transaction.vendorPayout.findUnique({
          where: { id: payout.id },
          select: { attemptCount: true, status: true }
        });
        if (!current || !["READY", "FAILED"].includes(current.status)) return null;
        const attemptNumber = current.attemptCount + 1;
        const claimed = await transaction.vendorPayout.updateMany({
          where: {
            id: payout.id,
            status: { in: ["READY", "FAILED"] },
            transferStatus: { not: "PROCESSING" },
            attemptCount: current.attemptCount,
            order: payoutEligibleOrder(new Date(), cutoff)
          },
          data: { attemptCount: { increment: 1 }, lastAttemptAt: new Date(), transferStatus: "PROCESSING", failureReason: null }
        });
        if (claimed.count !== 1) return null;
        return transaction.vendorPayoutAttempt.create({
          data: { payoutId: payout.id, attemptNumber, status: "PROCESSING", approvedByUserId }
        });
      });
      if (!attempt) continue;
      attemptId = attempt.id;
      const transferGroup = `gramerbazaar_${order.id}`;
      const priorTransfers = await stripe.transfers.list({ transfer_group: transferGroup, limit: 100 });
      const existing = priorTransfers.data.find((transfer) => {
        const destination = typeof transfer.destination === "string" ? transfer.destination : transfer.destination?.id;
        return destination === payout.vendor.stripeAccountId &&
          transfer.metadata.orderId === order.id &&
          transfer.metadata.vendorId === payout.vendorId;
      });
      const transfer = existing ?? await stripe.transfers.create({
        amount: cents,
        currency: order.currency.toLowerCase(),
        destination: payout.vendor.stripeAccountId,
        ...(chargeId ? { source_transaction: chargeId } : {}),
        transfer_group: transferGroup,
        metadata: { orderId: order.id, vendorId: payout.vendorId }
      }, { idempotencyKey: `release-${order.id}-${payout.vendorId}` });
      if (transfer.amount !== cents) {
        throw new Error(`Stripe transfer amount does not match the held balance for order ${order.orderNumber}.`);
      }

      await prisma.$transaction(async (transaction) => {
        const updated = await transaction.vendorPayout.updateMany({
          where: { id: payout.id, status: { in: ["READY", "FAILED"] } },
          data: {
            stripeTransferId: transfer.id,
            status: "TRANSFERRED",
            transferStatus: "SUCCEEDED",
            failureReason: null,
            payoutMethod: "STRIPE",
            payoutProvider: "STRIPE_CONNECT",
            payoutDestination: payout.vendor.stripeAccountId,
            payoutTransactionId: transfer.id,
            releasedAt: new Date(),
            releasedByUserId: approvedByUserId
          }
        });
        await transaction.vendorPayoutAttempt.update({
          where: { id: attempt.id },
          data: { status: "SUCCEEDED", stripeTransferId: transfer.id, failureReason: null }
        });
        if (updated.count !== 1) return;
        await transaction.vendorWallet.upsert({
          where: { vendorId: payout.vendorId },
          update: {
            availableBalance: { decrement: payout.amount },
            paidBalance: { increment: payout.amount }
          },
          create: { vendorId: payout.vendorId, paidBalance: payout.amount }
        });
        const payoutAmount = new Prisma.Decimal((transfer.amount / 100).toFixed(2)).negated();
        await transaction.financialLedgerEntry.createMany({
          data: [
            {
              orderId: order.id,
              vendorId: payout.vendorId,
              accountType: "VENDOR",
              type: "PAYOUT",
              amount: payoutAmount,
              currency: order.currency,
              description: `Vendor payout for order ${order.orderNumber}`,
              idempotencyKey: `payout-ledger-vendor-${order.id}-${payout.vendorId}`,
              stripeObjectId: transfer.id
            },
            {
              orderId: order.id,
              vendorId: payout.vendorId,
              accountType: "MARKETPLACE",
              type: "PAYOUT",
              amount: payoutAmount,
              currency: order.currency,
              description: `Vendor payout for order ${order.orderNumber}`,
              idempotencyKey: `payout-ledger-marketplace-${order.id}-${payout.vendorId}`,
              stripeObjectId: transfer.id
            }
          ],
          skipDuplicates: true
        });
        await transaction.notification.create({
          data: { userId: payout.vendor.userId, title: "Payment released", message: `Your payment has been released. ${order.currency} ${(transfer.amount / 100).toFixed(2)} for order ${order.orderNumber} was sent to your Stripe account.` }
        });
        await logPayout(transaction, {
          idempotencyKey: `released-${payout.id}-${transfer.id}`,
          action: approvedByUserId ? "RELEASED" : "AUTO_RELEASED",
          payoutId: payout.id, orderId: order.id, vendorId: payout.vendorId,
          fromStatus: payout.status, toStatus: "TRANSFERRED",
          amount: payout.amount, transactionId: transfer.id, actorUserId: approvedByUserId,
          message: `Stripe Connect transfer ${transfer.id} to ${payout.vendor.stripeAccountId}.`
        });
      });
    } catch (error) {
      if (attemptId) {
        await prisma.vendorPayoutAttempt.updateMany({
          where: { id: attemptId, status: "PROCESSING" },
          data: { status: "FAILED", failureReason: stripeTransferFailure(error, !chargeId) }
        });
      }
      const newlyFailed = await prisma.vendorPayout.updateMany({
        where: { id: payout.id, status: { in: ["READY", "FAILED"] } },
        data: {
          status: "FAILED",
          transferStatus: "FAILED",
          failureReason: stripeTransferFailure(error, !chargeId)
        }
      });
      await logPayout(prisma, {
        idempotencyKey: `release-failed-${payout.id}-${attemptId ?? Date.now()}`,
        action: "RELEASE_FAILED",
        payoutId: payout.id, orderId: order.id, vendorId: payout.vendorId,
        fromStatus: payout.status, toStatus: "FAILED", amount: payout.amount, actorUserId: approvedByUserId,
        message: error instanceof Error ? error.message.slice(0, 500) : "Stripe transfer failed."
      });
      if (newlyFailed.count === 1) {
        await prisma.notification.create({
          data: { userId: payout.vendor.userId, title: "Payout failed", message: `The payout for order ${order.orderNumber} could not be sent. An administrator must review it before retrying.` }
        });
        await notifyAdmins("Vendor payout failed", `Stripe could not send the payout for order ${order.orderNumber}, vendor ${payout.vendorId}: ${error instanceof Error ? error.message.slice(0, 400) : "Unknown Stripe error."}`);
      }
    }
  }
}

export async function processDeliveryAndPayouts() {
  const now = new Date();
  const settings = await getPayoutSettings();
  const cutoff = holdCutoff(settings, now);
  const awaitingAcceptance = await prisma.order.findMany({
    where: {
      status: "DELIVERY_PENDING_CONFIRMATION",
      disputeWindowEndsAt: { lte: now },
      deliveryDisputes: { none: { status: { in: [...unresolvedDisputeStatuses] } } },
      stripeDisputes: { none: { status: { in: [...activeChargeDisputeStatuses] } } },
      paypalDisputes: noActivePayPalDispute
    },
    select: { id: true, orderNumber: true, userId: true }
  });
  for (const order of awaitingAcceptance) {
    await acceptDelivery(order.id, order.orderNumber, order.userId, now);
  }

  const expiredWindows = await prisma.order.findMany({
    where: {
      ...pastHoldPeriod(cutoff),
      status: "RETURN_WINDOW_ACTIVE",
      paymentStatus: "PAID",
      returnWindowEndsAt: { lte: now },
      stripeDisputes: { none: { status: { in: [...activeChargeDisputeStatuses] } } },
      paypalDisputes: noActivePayPalDispute,
      returnCases: {
        none: {
          OR: [
            { status: { notIn: [...terminalCaseStatuses] } },
            { refunds: { some: { status: { in: [...pendingRefundStatuses] } } } }
          ]
        }
      },
      deliveryDisputes: {
        none: {
          OR: [
            { status: { in: [...unresolvedDisputeStatuses] } },
            { refundRecord: { is: { status: { in: [...pendingRefundStatuses] } } } }
          ]
        }
      }
    },
    select: { id: true, orderNumber: true, userId: true }
  });
  for (const order of expiredWindows) {
    const promoted = await prisma.order.updateMany({
      where: {
        ...pastHoldPeriod(cutoff),
        id: order.id,
        status: "RETURN_WINDOW_ACTIVE",
        returnWindowEndsAt: { lte: now },
        deliveryDisputes: {
          none: {
            OR: [
              { status: { in: [...unresolvedDisputeStatuses] } },
              { refundRecord: { is: { status: { in: [...pendingRefundStatuses] } } } }
            ]
          }
        },
        stripeDisputes: { none: { status: { in: [...activeChargeDisputeStatuses] } } },
        paypalDisputes: noActivePayPalDispute,
        returnCases: {
          none: {
            OR: [
              { status: { notIn: [...terminalCaseStatuses] } },
              { refunds: { some: { status: { in: [...pendingRefundStatuses] } } } }
            ]
          }
        }
      },
      data: { status: "PAYOUT_READY", payoutReadyAt: now }
    });
    if (promoted.count !== 1) continue;
    const heldPayouts = await prisma.vendorPayout.findMany({
      where: { orderId: order.id, status: "HELD" },
      select: { id: true, vendorId: true, amount: true }
    });
    for (const payout of heldPayouts) {
      try {
        await prisma.$transaction(async (transaction) => {
          const wallet = await transaction.vendorWallet.findUnique({
            where: { vendorId: payout.vendorId },
            select: { recoveryBalance: true }
          });
          if (!wallet) throw new Error("Vendor wallet is missing.");
          const recovered = Prisma.Decimal.min(wallet.recoveryBalance, payout.amount);
          const payable = payout.amount.sub(recovered);
          const walletUpdated = await transaction.vendorWallet.updateMany({
            where: {
              vendorId: payout.vendorId,
              pendingBalance: { gte: payout.amount },
              recoveryBalance: wallet.recoveryBalance
            },
            data: {
              pendingBalance: { decrement: payout.amount },
              availableBalance: { increment: payable },
              recoveryBalance: { decrement: recovered },
              recoveredAmount: { increment: recovered }
            }
          });
          if (walletUpdated.count !== 1) throw new Error("Held wallet balance does not cover this payout.");
          const payoutUpdated = await transaction.vendorPayout.updateMany({
            where: { orderId: order.id, vendorId: payout.vendorId, status: "HELD" },
            data: { amount: payable, status: payable.isZero() ? "NO_PAYOUT_DUE" : "READY" }
          });
          if (payoutUpdated.count !== 1) throw new Error("Payout was changed by another worker.");
          await logPayout(transaction, {
            idempotencyKey: `ready-${payout.id}`,
            action: payable.isZero() ? "NO_PAYOUT_DUE" : "AWAITING_RELEASE",
            payoutId: payout.id, orderId: order.id, vendorId: payout.vendorId,
            fromStatus: "HELD", toStatus: payable.isZero() ? "NO_PAYOUT_DUE" : "READY", amount: payable,
            message: recovered.greaterThan(0) ? `Hold period ended; ${recovered.toFixed(2)} applied to recovery balance.` : "Delivery accepted, return window and hold period ended."
          });
          if (recovered.greaterThan(0)) {
            await transaction.financialLedgerEntry.create({
              data: {
                orderId: order.id,
                vendorId: payout.vendorId,
                accountType: "VENDOR",
                type: "ADJUSTMENT",
                amount: recovered.negated(),
                currency: MARKET_CURRENCY,
                description: `Recovery balance offset from released earnings for order ${order.orderNumber}`,
                idempotencyKey: `recovery-offset-release-${order.id}-${payout.vendorId}`
              }
            });
          }
        });
      } catch (error) {
        await prisma.vendorPayout.updateMany({
          where: { orderId: order.id, vendorId: payout.vendorId, status: "HELD" },
          data: { status: "WALLET_ERROR" }
        });
        await notifyAdmins("Vendor wallet reconciliation failed", `Held balance did not match payout amount for order ${order.orderNumber}, vendor ${payout.vendorId}.`);
        console.error(`Vendor wallet reconciliation failed for order ${order.orderNumber}.`, error);
        continue;
      }
      const vendor = await prisma.vendor.findUnique({ where: { id: payout.vendorId }, select: { userId: true } });
      if (vendor) {
        await prisma.notification.create({
          data: {
            userId: vendor.userId,
            title: "Payout awaiting approval",
            message: `Your earnings for order ${order.orderNumber} passed the return-protection hold and are awaiting administrator approval. Any outstanding recovery balance was deducted.`
          }
        });
      }
    }
    await prisma.notification.create({
      data: { userId: order.userId, title: "Return window ended", message: `The return-protection window for order ${order.orderNumber} has ended.` }
    });
  }

  const completed = await prisma.order.updateMany({
    where: { status: "PAID_OUT", paidOutAt: { lte: new Date(now.getTime() - 60 * 60 * 1000) } },
    data: { status: "COMPLETED" }
  });
  return {
    acceptedDeliveries: awaitingAcceptance.length,
    expiredReturnWindows: expiredWindows.length,
    completedOrders: completed.count
  };
}

export class PayoutBelowMinimumError extends Error {
  constructor(readonly total: number, readonly minimum: number) {
    super(`This vendor's releasable total ${total.toFixed(2)} is below the minimum payout ${minimum.toFixed(2)}.`);
    this.name = "PayoutBelowMinimumError";
  }
}

/** Sum of a vendor's payouts that are releasable right now. */
export async function releasableVendorTotal(vendorId: string, cutoff: Date) {
  const total = await prisma.vendorPayout.aggregate({
    where: { vendorId, status: { in: ["READY", "FAILED"] }, transferStatus: { not: "PROCESSING" }, order: payoutEligibleOrder(new Date(), cutoff) },
    _sum: { amount: true }
  });
  return Number(total._sum.amount ?? 0);
}

/**
 * "Release Payment": send the vendor's earnings for one order through Stripe Connect.
 * adminUserId null = automatic release. Below the minimum payout amount the release is refused
 * unless the admin confirms (overrideMinimum).
 */
export async function approveVendorPayout(payoutId: string, adminUserId: string | null, stripe: Stripe, options: { overrideMinimum?: boolean } = {}) {
  const settings = await getPayoutSettings();
  const cutoff = holdCutoff(settings);
  const payout = await prisma.vendorPayout.findFirst({
    where: {
      id: payoutId,
      status: { in: ["READY", "FAILED"] },
      transferStatus: { not: "PROCESSING" },
      order: payoutEligibleOrder(new Date(), cutoff)
    },
    include: {
      order: true,
      vendor: { select: { stripeAccountId: true, userId: true, paypalEmail: true, venmoUsername: true, payoutMethod: true } }
    }
  });
  if (!payout) throw new Error("Payout is not eligible for approval or is already processing.");
  // Paid out on the processor that collected the payment: card → Stripe Connect, PayPal/Venmo/Pay
  // Later → PayPal Payouts (see payout-routing.ts).
  const route = resolvePayoutRoute(payout.vendor, payout.order);
  if (!route.payoutDestination) {
    throw new Error(route.payoutProvider === "STRIPE_CONNECT"
      ? "The vendor has not connected Stripe Connect (required for payouts). Ask the vendor to connect Stripe in Earnings."
      : "The vendor has no PayPal account on file for this PayPal order.");
  }
  if (settings.minimumAmount > 0 && !options.overrideMinimum) {
    const total = await releasableVendorTotal(payout.vendorId, cutoff);
    if (total < settings.minimumAmount) throw new PayoutBelowMinimumError(total, settings.minimumAmount);
  }
  await logPayout(prisma, {
    idempotencyKey: `release-requested-${payout.id}-${payout.attemptCount + 1}`,
    action: adminUserId ? "RELEASE_REQUESTED" : "AUTO_RELEASE_REQUESTED",
    payoutId: payout.id, orderId: payout.orderId, vendorId: payout.vendorId,
    fromStatus: payout.status, amount: payout.amount, actorUserId: adminUserId,
    message: options.overrideMinimum ? "Released below the minimum payout amount (admin confirmed)." : null
  });
  if (route.payoutProvider === "PAYPAL_PAYOUTS") {
    // Vendor chose PayPal and the customer paid with PayPal/Venmo: paid from the PayPal balance.
    await releasePayPalPayout(payout.id, adminUserId, cutoff);
  } else {
    await releaseVendorPayout(stripe, adminUserId, cutoff, { ...payout.order, payouts: [payout] });
  }
  const saved = await prisma.vendorPayout.findUniqueOrThrow({ where: { id: payoutId } });
  const pending = saved.transferStatus === "PROCESSING" && saved.payoutProvider === "PAYPAL_PAYOUTS";
  if (!pending && saved.status !== "TRANSFERRED" && saved.status !== "NO_PAYOUT_DUE") {
    throw new Error(saved.failureReason || "Payout was not transferred. It may be processing or no longer eligible.");
  }
  await markOrderPaidOutIfComplete(payout.orderId);
  return saved;
}

async function markOrderPaidOutIfComplete(orderId: string) {
  const remaining = await prisma.vendorPayout.count({
    where: { orderId, status: { notIn: ["TRANSFERRED", "NO_PAYOUT_DUE"] } }
  });
  if (remaining === 0) {
    await prisma.order.updateMany({
      where: { id: orderId, status: "PAYOUT_READY" },
      data: { status: "PAID_OUT", paidOutAt: new Date() }
    });
  }
}

/**
 * Release with the PayPal Payouts API (vendor chose PayPal and the customer paid with PayPal/Venmo;
 * paid from the GramerBazaar PayPal balance to the vendor's PayPal email or Venmo handle). PayPal confirms asynchronously: the payout stays "Release in progress" until the
 * payout item succeeds (webhook PAYMENT.PAYOUTS-ITEM.* or the cron sync), then is marked paid.
 */
async function releasePayPalPayout(payoutId: string, approvedByUserId: string | null, cutoff: Date) {
  const payout = await prisma.vendorPayout.findUniqueOrThrow({
    where: { id: payoutId },
    include: {
      order: { select: { id: true, orderNumber: true, currency: true, paymentProvider: true, paymentMethod: true } },
      vendor: { select: { userId: true, stripeAccountId: true, paypalEmail: true, venmoUsername: true, payoutMethod: true } }
    }
  });
  const route = resolvePayoutRoute(payout.vendor, payout.order);
  if (route.payoutProvider !== "PAYPAL_PAYOUTS" || !route.payoutDestination) {
    throw new Error("This payout is not routed to PayPal (vendor payout settings changed). Release it again to use Stripe Connect.");
  }
  const cents = Math.round(Number(payout.amount) * 100);
  if (cents <= 0) {
    await prisma.vendorPayout.updateMany({ where: { id: payout.id, status: { in: ["READY", "FAILED"] } }, data: { status: "NO_PAYOUT_DUE" } });
    return;
  }
  const attempt = await prisma.$transaction(async (transaction) => {
    const current = await transaction.vendorPayout.findUnique({ where: { id: payout.id }, select: { attemptCount: true, status: true } });
    if (!current || !["READY", "FAILED"].includes(current.status)) return null;
    const claimed = await transaction.vendorPayout.updateMany({
      where: { id: payout.id, status: { in: ["READY", "FAILED"] }, transferStatus: { not: "PROCESSING" }, attemptCount: current.attemptCount, order: payoutEligibleOrder(new Date(), cutoff) },
      data: {
        attemptCount: { increment: 1 }, lastAttemptAt: new Date(), transferStatus: "PROCESSING", failureReason: null,
        payoutProvider: "PAYPAL_PAYOUTS", payoutMethod: route.payoutMethod, payoutDestination: route.payoutDestination,
        releasedByUserId: approvedByUserId
      }
    });
    if (claimed.count !== 1) return null;
    return transaction.vendorPayoutAttempt.create({ data: { payoutId: payout.id, attemptNumber: current.attemptCount + 1, status: "PROCESSING", approvedByUserId } });
  });
  if (!attempt) return;
  const methodName = payoutMethodLabels[route.payoutMethod];
  try {
    const batch = await createPayPalPayout({
      senderBatchId: `gramerbazaar-${payout.id}-${attempt.attemptNumber}`,
      senderItemId: payout.id,
      amountCents: cents,
      currency: payout.order.currency,
      wallet: route.payoutMethod === "VENMO" ? "VENMO" : "PAYPAL",
      receiver: route.payoutDestination,
      note: `Your payment for GramerBazaar order ${payout.order.orderNumber} has been released.`
    });
    const batchId = batch.batch_header.payout_batch_id;
    await prisma.vendorPayout.update({ where: { id: payout.id }, data: { payoutBatchId: batchId } });
    await logPayout(prisma, {
      idempotencyKey: `paypal-payout-sent-${payout.id}-${attempt.attemptNumber}`,
      action: approvedByUserId ? "PAYPAL_PAYOUT_SENT" : "AUTO_PAYPAL_PAYOUT_SENT",
      payoutId: payout.id, orderId: payout.order.id, vendorId: payout.vendorId, fromStatus: payout.status,
      amount: payout.amount, actorUserId: approvedByUserId,
      message: `PayPal Payouts batch ${batchId} to ${methodName} ${route.payoutDestination}.`
    });
    // Usually PENDING right after creation; check once, then the webhook / cron finishes it.
    const latest = batch.items?.[0] ?? (await getPayPalPayoutBatch(batchId).catch(() => null))?.items?.[0];
    if (latest) await applyPayPalPayoutItem(payout.id, latest);
  } catch (error) {
    const reason = error instanceof PayPalApiError && error.issue
      ? `PayPal Payouts: ${error.issue}${error.issue === "AUTHORIZATION_ERROR" || error.status === 403 ? " (Payouts is not enabled on the PayPal business account)" : ""}`
      : error instanceof Error ? error.message : "PayPal payout failed.";
    await failPayPalPayout(payout.id, reason.slice(0, 1000));
  }
}

/** Apply a PayPal payout item status to our payout. Idempotent (webhook, cron and release all call it). */
export async function applyPayPalPayoutItem(payoutId: string, item: PayPalPayoutItem) {
  const outcome = classifyPayoutItemStatus(item.transaction_status);
  if (outcome === "PENDING") return "PENDING" as const;
  if (outcome === "FAILED") {
    await failPayPalPayout(payoutId, `PayPal payout ${item.transaction_status?.toLowerCase() ?? "failed"}${item.errors?.message ? `: ${item.errors.message}` : ""}`, item.payout_item_id);
    return "FAILED" as const;
  }
  const payout = await prisma.vendorPayout.findUnique({
    where: { id: payoutId },
    include: { order: { select: { id: true, orderNumber: true, currency: true } }, vendor: { select: { userId: true } } }
  });
  if (!payout) return "FAILED" as const;
  const transactionId = item.transaction_id ?? item.payout_item_id;
  const methodName = payout.payoutMethod === "VENMO" ? "Venmo" : "PayPal";
  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.vendorPayout.updateMany({
      where: { id: payout.id, transferStatus: "PROCESSING", status: { in: ["READY", "FAILED"] } },
      data: { status: "TRANSFERRED", transferStatus: "SUCCEEDED", failureReason: null, payoutTransactionId: transactionId, releasedAt: new Date() }
    });
    if (updated.count !== 1) return;
    await transaction.vendorPayoutAttempt.updateMany({ where: { payoutId: payout.id, status: "PROCESSING" }, data: { status: "SUCCEEDED", failureReason: null } });
    await transaction.vendorWallet.upsert({
      where: { vendorId: payout.vendorId },
      update: { availableBalance: { decrement: payout.amount }, paidBalance: { increment: payout.amount } },
      create: { vendorId: payout.vendorId, paidBalance: payout.amount }
    });
    await transaction.financialLedgerEntry.createMany({
      data: (["VENDOR", "MARKETPLACE"] as const).map((accountType) => ({
        orderId: payout.order.id,
        vendorId: payout.vendorId,
        accountType,
        type: "PAYOUT" as const,
        amount: payout.amount.negated(),
        currency: payout.order.currency,
        description: `Vendor ${methodName} payout for order ${payout.order.orderNumber}`,
        idempotencyKey: `payout-ledger-${accountType === "VENDOR" ? "vendor" : "marketplace"}-${payout.order.id}-${payout.vendorId}`,
        stripeObjectId: transactionId
      })),
      skipDuplicates: true
    });
    await transaction.notification.create({
      data: { userId: payout.vendor.userId, title: "Payment released", message: `Your payment has been released. ${payout.order.currency} ${payout.amount.toFixed(2)} for order ${payout.order.orderNumber} was sent to your ${methodName} account ${payout.payoutDestination ?? ""}.`.trim() }
    });
    await logPayout(transaction, {
      idempotencyKey: `released-${payout.id}-${transactionId}`,
      action: payout.releasedByUserId ? "RELEASED" : "AUTO_RELEASED",
      payoutId: payout.id, orderId: payout.order.id, vendorId: payout.vendorId,
      fromStatus: payout.status, toStatus: "TRANSFERRED", amount: payout.amount,
      transactionId, actorUserId: payout.releasedByUserId,
      message: `PayPal Payouts ${methodName} payment to ${payout.payoutDestination ?? "vendor"} completed.`
    });
  });
  await markOrderPaidOutIfComplete(payout.order.id);
  return "SUCCEEDED" as const;
}

async function failPayPalPayout(payoutId: string, reason: string, payoutItemId?: string) {
  const payout = await prisma.vendorPayout.findUnique({
    where: { id: payoutId },
    include: { order: { select: { id: true, orderNumber: true } }, vendor: { select: { userId: true } } }
  });
  if (!payout) return;
  const updated = await prisma.vendorPayout.updateMany({
    where: { id: payoutId, status: { in: ["READY", "FAILED"] }, transferStatus: "PROCESSING" },
    data: { status: "FAILED", transferStatus: "FAILED", failureReason: reason }
  });
  await prisma.vendorPayoutAttempt.updateMany({ where: { payoutId, status: "PROCESSING" }, data: { status: "FAILED", failureReason: reason } });
  if (updated.count !== 1) return;
  await logPayout(prisma, {
    idempotencyKey: `release-failed-${payoutId}-${payoutItemId ?? payout.attemptCount}`,
    action: "RELEASE_FAILED",
    payoutId, orderId: payout.order.id, vendorId: payout.vendorId, fromStatus: payout.status, toStatus: "FAILED",
    amount: payout.amount, actorUserId: payout.releasedByUserId, message: reason
  });
  await prisma.notification.create({
    data: { userId: payout.vendor.userId, title: "Payout failed", message: `The payout for order ${payout.order.orderNumber} could not be sent. Check your PayPal / Venmo details in Earnings.` }
  });
  await notifyAdmins("Vendor PayPal payout failed", `Order ${payout.order.orderNumber}, vendor ${payout.vendorId}: ${reason.slice(0, 400)}`);
}

/** Cron backstop: finish PayPal payouts still waiting for PayPal's confirmation. */
export async function syncPendingPayPalPayouts() {
  const pending = await prisma.vendorPayout.findMany({
    where: { payoutProvider: "PAYPAL_PAYOUTS", transferStatus: "PROCESSING", payoutBatchId: { not: null } },
    select: { id: true, payoutBatchId: true },
    take: 100
  });
  const result = { checked: pending.length, succeeded: 0, failed: 0, pending: 0, errors: 0 };
  for (const payout of pending) {
    try {
      const batch = await getPayPalPayoutBatch(payout.payoutBatchId!);
      const item = batch.items?.find((entry) => entry.payout_item?.sender_item_id === payout.id) ?? batch.items?.[0];
      if (!item) { result.pending++; continue; }
      const outcome = await applyPayPalPayoutItem(payout.id, item);
      if (outcome === "SUCCEEDED") result.succeeded++;
      else if (outcome === "FAILED") result.failed++;
      else result.pending++;
    } catch (error) {
      result.errors++;
      console.error("PayPal payout sync failed.", { payoutId: payout.id, error });
    }
  }
  return result;
}

/**
 * Record a vendor payout an administrator sent manually with PayPal or Venmo to the vendor's
 * configured PayPal email / Venmo username. Mirrors the wallet and ledger bookkeeping of an
 * automated Stripe transfer. Works for any customer payment method (Stripe, PayPal, Venmo, cash).
 */
export async function recordManualVendorPayout(payoutId: string, adminUserId: string, payoutTransactionId: string) {
  const cutoff = holdCutoff(await getPayoutSettings());
  const payout = await prisma.vendorPayout.findFirst({
    where: { id: payoutId, status: { in: ["READY", "FAILED"] }, transferStatus: { not: "PROCESSING" }, order: payoutEligibleOrder(new Date(), cutoff) },
    include: {
      order: { select: { id: true, orderNumber: true, currency: true, paymentProvider: true, paymentMethod: true } },
      vendor: { select: { userId: true, paypalEmail: true, venmoUsername: true, stripeAccountId: true, payoutMethod: true } }
    }
  });
  if (!payout) throw new Error("Payout is not eligible for approval or is already processing.");
  // Fallback when the payout was sent outside the automated rails (e.g. PayPal Payouts not enabled).
  const route = { ...resolvePayoutRoute(payout.vendor, payout.order), payoutProvider: "MANUAL" as const };
  const methodName = payoutMethodLabels[route.payoutMethod];
  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.vendorPayout.updateMany({
      where: { id: payout.id, status: { in: ["READY", "FAILED"] }, transferStatus: { not: "PROCESSING" } },
      data: {
        status: "TRANSFERRED",
        transferStatus: "SUCCEEDED",
        failureReason: null,
        payoutMethod: route.payoutMethod,
        payoutProvider: route.payoutProvider,
        payoutDestination: route.payoutDestination,
        payoutTransactionId,
        paidManuallyAt: new Date(),
        paidManuallyByUserId: adminUserId,
        releasedAt: new Date(),
        releasedByUserId: adminUserId,
        attemptCount: { increment: 1 },
        lastAttemptAt: new Date()
      }
    });
    if (updated.count !== 1) throw new Error("Payout was changed by another administrator.");
    await transaction.vendorPayoutAttempt.create({
      data: { payoutId: payout.id, attemptNumber: payout.attemptCount + 1, status: "SUCCEEDED", approvedByUserId: adminUserId }
    });
    await transaction.vendorWallet.upsert({
      where: { vendorId: payout.vendorId },
      update: { availableBalance: { decrement: payout.amount }, paidBalance: { increment: payout.amount } },
      create: { vendorId: payout.vendorId, paidBalance: payout.amount }
    });
    await transaction.financialLedgerEntry.createMany({
      data: [
        {
          orderId: payout.order.id,
          vendorId: payout.vendorId,
          accountType: "VENDOR",
          type: "PAYOUT",
          amount: payout.amount.negated(),
          currency: payout.order.currency,
          description: `Vendor ${methodName} payout for order ${payout.order.orderNumber}`,
          idempotencyKey: `payout-ledger-vendor-${payout.order.id}-${payout.vendorId}`,
          stripeObjectId: payoutTransactionId
        },
        {
          orderId: payout.order.id,
          vendorId: payout.vendorId,
          accountType: "MARKETPLACE",
          type: "PAYOUT",
          amount: payout.amount.negated(),
          currency: payout.order.currency,
          description: `Vendor ${methodName} payout for order ${payout.order.orderNumber}`,
          idempotencyKey: `payout-ledger-marketplace-${payout.order.id}-${payout.vendorId}`,
          stripeObjectId: payoutTransactionId
        }
      ],
      skipDuplicates: true
    });
    await transaction.notification.create({
      data: { userId: payout.vendor.userId, title: "Payment released", message: `Your payment has been released. ${payout.order.currency} ${payout.amount.toFixed(2)} for order ${payout.order.orderNumber} was sent by ${methodName} to ${route.payoutDestination} (transaction ${payoutTransactionId}).` }
    });
    await logPayout(transaction, {
      idempotencyKey: `released-${payout.id}-${payoutTransactionId}`,
      action: "RELEASED_MANUALLY",
      payoutId: payout.id, orderId: payout.order.id, vendorId: payout.vendorId,
      fromStatus: payout.status, toStatus: "TRANSFERRED", amount: payout.amount,
      transactionId: payoutTransactionId, actorUserId: adminUserId,
      message: `${methodName} payout to ${route.payoutDestination}.`
    });
  });
  const remaining = await prisma.vendorPayout.count({ where: { orderId: payout.orderId, status: { notIn: ["TRANSFERRED", "NO_PAYOUT_DUE"] } } });
  if (remaining === 0) {
    await prisma.order.updateMany({ where: { id: payout.orderId, status: "PAYOUT_READY" }, data: { status: "PAID_OUT", paidOutAt: new Date() } });
  }
  return prisma.vendorPayout.findUniqueOrThrow({ where: { id: payoutId } });
}

export async function beginReturnWindow(orderId: string, customerId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId: customerId },
    select: { id: true, orderNumber: true, userId: true, status: true, disputeWindowEndsAt: true }
  });
  if (!order || order.status !== "DELIVERY_PENDING_CONFIRMATION") {
    throw new Error("This order is not awaiting delivery confirmation.");
  }
  const now = new Date();
  if (order.disputeWindowEndsAt && order.disputeWindowEndsAt < now) {
    throw new Error("The delivery response period has ended. The system will confirm delivery automatically.");
  }
  return acceptDelivery(order.id, order.orderNumber, order.userId, now);
}


/**
 * Auto release (Payout Mode = Automatic, OFF by default): release every eligible payout whose vendor's
 * releasable total meets the minimum. Card orders → Stripe Connect; PayPal/Venmo orders → PayPal Payouts.
 */
export async function autoReleasePayouts(stripe: Stripe) {
  const settings = await getPayoutSettings();
  if (!settings.autoRelease) return { enabled: false as const };
  const cutoff = holdCutoff(settings);
  const ready = await prisma.vendorPayout.findMany({
    where: { status: "READY", transferStatus: { not: "PROCESSING" }, order: payoutEligibleOrder(new Date(), cutoff) },
    select: { id: true, vendorId: true, amount: true, order: { select: { paymentProvider: true, paymentMethod: true } }, vendor: { select: { stripeAccountId: true, paypalEmail: true, venmoUsername: true, payoutMethod: true } } },
    orderBy: { createdAt: "asc" },
    take: 200
  });
  const byVendor = new Map<string, typeof ready>();
  for (const payout of ready) {
    if (!resolvePayoutRoute(payout.vendor, payout.order).payoutDestination) continue;
    byVendor.set(payout.vendorId, [...(byVendor.get(payout.vendorId) ?? []), payout]);
  }
  const result = { enabled: true as const, released: 0, failed: 0, belowMinimum: 0 };
  for (const payouts of byVendor.values()) {
    const total = payouts.reduce((sum, payout) => sum + Number(payout.amount), 0);
    if (total < settings.minimumAmount) {
      result.belowMinimum += payouts.length;
      continue;
    }
    for (const payout of payouts) {
      try {
        await approveVendorPayout(payout.id, null, stripe, { overrideMinimum: true });
        result.released++;
      } catch (error) {
        result.failed++;
        console.error("Auto release failed.", { payoutId: payout.id, error });
      }
    }
  }
  return result;
}
