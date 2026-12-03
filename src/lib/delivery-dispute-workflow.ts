import { Prisma } from "@prisma/client";
import { notifyCustomer } from "@/lib/notification-recipients";
import { logPayout } from "@/lib/payout-management";
import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { notifyAdmins } from "@/lib/return-workflow";
import { prepareAffiliateDeliveryRefund, settleAffiliateDeliveryRefund } from "@/lib/affiliate-delivery-refund";
import { createPayPalRefund, refundablePayment, refundProviderName } from "@/lib/payment-refunds";
import { LOST_PAYPAL_DISPUTE_OUTCOMES } from "@/lib/payment-dispute-filters";

const activeDisputeStatuses = ["OPEN", "MANUAL_REVIEW", "UNDER_REVIEW", "REFUND_APPROVED", "CARRIER_LOSS"] as const;

export async function startDeliveryDisputeRefund(
  disputeId: string,
  actorId: string,
  stripe: Stripe,
  resolution: "REFUND_APPROVED" | "CARRIER_LOSS"
) {
  const dispute = await prisma.deliveryDispute.findUnique({
    where: { id: disputeId },
    include: {
      order: {
        include: {
          items: { select: { id: true, vendorId: true, marketplaceFee: true, vendorEarnings: true } },
          payouts: { select: { vendorId: true, amount: true, stripeTransferId: true, shippingAmount: true } }
        }
      },
      refundRecord: true
    }
  });
  if (!dispute) throw new Error("Delivery dispute not found.");
  const payment = refundablePayment(dispute.order);
  if (!payment) {
    throw new Error("This order does not have a refundable Stripe, PayPal or Venmo payment.");
  }
  const paypalDispute = await prisma.payPalDispute.findFirst({
    where: { orderId: dispute.orderId, OR: [{ status: { not: "RESOLVED" } }, { outcome: { in: [...LOST_PAYPAL_DISPUTE_OUTCOMES] } }] },
    select: { paypalDisputeId: true }
  });
  if (paypalDispute) throw new Error(`PayPal dispute ${paypalDispute.paypalDisputeId} exists for this order; resolve it in PayPal before issuing a refund.`);
  if (!activeDisputeStatuses.includes(dispute.status as (typeof activeDisputeStatuses)[number])) {
    throw new Error("This delivery dispute is not open for refund resolution.");
  }

  let refundRecord = dispute.refundRecord;
  if (!refundRecord) {
    const payoutsByVendor = new Map(dispute.order.payouts.map((payout) => [payout.vendorId, payout]));
    const earningsByVendor = new Map<string, Prisma.Decimal>();
    const commissionByVendor = new Map<string, Prisma.Decimal>();
    for (const item of dispute.order.items) {
      if (!item.vendorId) continue;
      earningsByVendor.set(
        item.vendorId,
        (earningsByVendor.get(item.vendorId) ?? new Prisma.Decimal(0)).add(item.vendorEarnings)
      );
      commissionByVendor.set(
        item.vendorId,
        (commissionByVendor.get(item.vendorId) ?? new Prisma.Decimal(0)).add(item.marketplaceFee)
      );
    }
    // Full refund returns the shipping too, so the vendor's shipping share is reclaimed as well.
    for (const payout of dispute.order.payouts) {
      if (!payout.shippingAmount.greaterThan(0)) continue;
      earningsByVendor.set(payout.vendorId, (earningsByVendor.get(payout.vendorId) ?? new Prisma.Decimal(0)).add(payout.shippingAmount));
    }
    refundRecord = await prisma.$transaction(async (transaction) => {
      const current = await transaction.deliveryDisputeRefund.findUnique({ where: { disputeId } });
      if (current) return current;
      const affiliateEarnings = await prepareAffiliateDeliveryRefund(transaction, dispute.orderId, disputeId);
      const reserved = await transaction.deliveryDisputeRefund.findUnique({ where: { disputeId } });
      if (reserved) return reserved;
      const created = await transaction.deliveryDisputeRefund.create({
        data: {
          disputeId,
          stripePaymentIntentId: payment.reference,
          refundProvider: payment.provider,
          amount: dispute.order.total,
          idempotencyKey: `delivery-dispute-refund-${disputeId}`
        }
      });
      if (affiliateEarnings.length) {
        await transaction.deliveryDisputeAffiliateAllocation.createMany({
          data: affiliateEarnings.map((earning) => ({ refundId: created.id, earningId: earning.id, amount: earning.amount }))
        });
      }
      await transaction.deliveryDisputeRefundAllocation.createMany({
        data: [...earningsByVendor.entries()].map(([vendorId, vendorAmount]) => {
          const payout = payoutsByVendor.get(vendorId);
          const transferAmount = payout?.amount ?? new Prisma.Decimal(0);
          return {
          refundId: created.id,
          vendorId,
          stripeTransferId: payout?.stripeTransferId ?? null,
          vendorAmount,
          transferAmount,
          commissionAmount: commissionByVendor.get(vendorId) ?? new Prisma.Decimal(0),
          reversalStatus: payout?.stripeTransferId && transferAmount.greaterThan(0) ? "PENDING" : "NOT_REQUIRED"
          };
        })
      });
      await transaction.deliveryDispute.update({
        where: { id: disputeId },
        data: { status: resolution, resolution: resolution === "CARRIER_LOSS" ? "Carrier loss; full order refund initiated." : "Administrator approved a full order refund." }
      });
      await transaction.deliveryDisputeAudit.create({
        data: { disputeId, actorId, action: resolution, details: { refundAmount: dispute.order.total.toString() } }
      });
      return created;
    });
  } else {
    if (refundRecord.status === "failed") {
      const failedRefund = refundRecord;
      const retried = await prisma.$transaction(async (transaction) => {
        const earnings = await prepareAffiliateDeliveryRefund(transaction, dispute.orderId, disputeId);
        const snapshots = await transaction.deliveryDisputeAffiliateAllocation.findMany({
          where: { refundId: failedRefund.id },
          select: { earningId: true, amount: true }
        });
        if (earnings.length !== snapshots.length || earnings.some((earning) =>
          !snapshots.some((snapshot) => snapshot.earningId === earning.id && snapshot.amount.equals(earning.amount))
        )) throw new Error("Affiliate earnings changed since the refund was reserved; administrator reconciliation is required.");
        return transaction.deliveryDisputeRefund.updateMany({
          where: { id: failedRefund.id, status: "failed", attemptCount: failedRefund.attemptCount },
          data: {
            status: "requested",
            failureReason: null,
            idempotencyKey: `delivery-dispute-refund-${disputeId}-${failedRefund.attemptCount + 1}`,
            attemptCount: { increment: 1 }
          }
        });
      });
      if (retried.count !== 1) throw new Error("The delivery-dispute refund is already being retried.");
      refundRecord = await prisma.deliveryDisputeRefund.findUniqueOrThrow({ where: { id: refundRecord.id } });
    }
    await prisma.deliveryDispute.update({
      where: { id: disputeId },
      data: { status: resolution, resolution: resolution === "CARRIER_LOSS" ? "Carrier loss; full order refund initiated." : "Administrator approved a full order refund." }
    });
  }

  if (refundRecord.status === "succeeded") {
    await settleDeliveryDisputeRefund(refundRecord.id, stripe);
    return { status: "succeeded", refundId: refundRecord.stripeRefundId };
  }

  if (refundRecord.refundProvider !== "STRIPE") {
    return startPayPalDisputeRefund(refundRecord, disputeId, actorId, stripe, dispute.order.currency, dispute.order.orderNumber);
  }

  let refund: Stripe.Refund;
  try {
    refund = await stripe.refunds.create({
      payment_intent: refundRecord.stripePaymentIntentId,
      amount: Math.round(Number(refundRecord.amount) * 100),
      metadata: { deliveryDisputeId: disputeId, deliveryDisputeRefundId: refundRecord.id }
    }, { idempotencyKey: refundRecord.idempotencyKey });
  } catch (error) {
    await prisma.deliveryDisputeRefund.update({
      where: { id: refundRecord.id },
      data: { status: "failed", failureReason: error instanceof Error ? error.message.slice(0, 1000) : "Stripe refund failed." }
    });
    await prisma.deliveryDispute.update({
      where: { id: disputeId },
      data: { status: "UNDER_REVIEW", resolution: "Stripe refund failed; administrator review is required." }
    });
    await prisma.deliveryDisputeAudit.create({
      data: { disputeId, actorId, action: "STRIPE_REFUND_FAILED", details: { message: error instanceof Error ? error.message.slice(0, 500) : "Stripe refund failed." } }
    });
    await notifyAdmins("Delivery dispute refund failed", `Stripe could not refund delivery dispute ${disputeId}.`);
    throw error;
  }
  await prisma.deliveryDisputeRefund.update({
    where: { id: refundRecord.id },
    data: { stripeRefundId: refund.id, status: refund.status ?? "pending", failureReason: null }
  });
  if (refund.status === "succeeded") await settleDeliveryDisputeRefund(refundRecord.id, stripe);
  return { status: refund.status ?? "pending", refundId: refund.id };
}

/** PayPal / Venmo leg of startDeliveryDisputeRefund: refund the capture, then settle exactly like Stripe. */
async function startPayPalDisputeRefund(
  refundRecord: { id: string; stripePaymentIntentId: string; amount: Prisma.Decimal; idempotencyKey: string; refundProvider: "STRIPE" | "PAYPAL" | "VENMO" },
  disputeId: string,
  actorId: string,
  stripe: Stripe,
  currency: string,
  orderNumber: string
) {
  const providerName = refundProviderName(refundRecord.refundProvider);
  let refund: Awaited<ReturnType<typeof createPayPalRefund>>;
  try {
    refund = await createPayPalRefund({
      captureId: refundRecord.stripePaymentIntentId,
      amountCents: Math.round(Number(refundRecord.amount) * 100),
      currency,
      idempotencyKey: refundRecord.idempotencyKey,
      customId: refundRecord.id
    });
  } catch (error) {
    await failDeliveryDisputeRefund(refundRecord.id, disputeId, error instanceof Error ? error.message : `${providerName} refund failed.`, actorId);
    throw error;
  }
  await prisma.deliveryDisputeRefund.update({
    where: { id: refundRecord.id },
    data: { stripeRefundId: refund.id, status: refund.status, failureReason: refund.failureReason }
  });
  if (refund.status === "succeeded") await settleDeliveryDisputeRefund(refundRecord.id, stripe);
  if (refund.status === "failed" || refund.status === "canceled") {
    await failDeliveryDisputeRefund(refundRecord.id, disputeId, refund.failureReason ?? `${providerName} declined the refund.`, actorId);
    throw new Error(`${providerName} declined the refund for order ${orderNumber}.`);
  }
  return { status: refund.status, refundId: refund.id };
}

/** A provider declined a delivery-dispute refund: same handling as a failed Stripe refund. */
export async function failDeliveryDisputeRefund(refundRecordId: string, disputeId: string, reason: string, actorId: string | null = null) {
  await prisma.deliveryDisputeRefund.update({
    where: { id: refundRecordId },
    data: { status: "failed", failureReason: reason.slice(0, 1000) }
  });
  await prisma.deliveryDispute.update({
    where: { id: disputeId },
    data: { status: "UNDER_REVIEW", resolution: "Refund failed; administrator review is required." }
  });
  await prisma.deliveryDisputeAudit.create({
    data: { disputeId, actorId, action: "REFUND_FAILED", details: { message: reason.slice(0, 500) } }
  });
  await notifyAdmins("Delivery dispute refund failed", `The refund for delivery dispute ${disputeId} failed: ${reason.slice(0, 300)}`);
}

export async function settleDeliveryDisputeRefund(refundId: string, stripe: Stripe) {
  const refund = await prisma.deliveryDisputeRefund.findUnique({
    where: { id: refundId },
    include: {
      dispute: { include: { order: { select: { id: true, orderNumber: true, currency: true, userId: true } } } },
      allocations: true
    }
  });
  if (!refund?.stripeRefundId) throw new Error("Delivery dispute refund is missing its Stripe refund ID.");

  const reversals = new Map<string, { status: string; reversalId?: string; failure?: string }>();
  for (const allocation of refund.allocations) {
    if (!allocation.vendorId || !allocation.stripeTransferId || Number(allocation.transferAmount) <= 0) continue;
    if (allocation.reversalStatus === "REVERSED") {
      reversals.set(allocation.id, { status: "REVERSED", reversalId: allocation.stripeReversalId ?? undefined });
      continue;
    }
    const claimed = await prisma.deliveryDisputeRefundAllocation.updateMany({
      where: { id: allocation.id, reversalStatus: { in: ["PENDING", "FAILED"] } },
      data: { reversalStatus: "PROCESSING", reversalAttempts: { increment: 1 }, failureReason: null }
    });
    if (!claimed.count) {
      reversals.set(allocation.id, { status: allocation.reversalStatus, reversalId: allocation.stripeReversalId ?? undefined, failure: allocation.failureReason ?? undefined });
      continue;
    }
    const current = await prisma.deliveryDisputeRefundAllocation.findUniqueOrThrow({
      where: { id: allocation.id },
      select: { reversalAttempts: true }
    });
    try {
      const reversal = await stripe.transfers.createReversal(
        allocation.stripeTransferId,
        { amount: Math.round(Number(allocation.transferAmount) * 100), metadata: { deliveryDisputeRefundId: refund.id, allocationId: allocation.id } },
        { idempotencyKey: `delivery-dispute-reversal-${allocation.id}-${current.reversalAttempts}` }
      );
      await prisma.deliveryDisputeRefundAllocation.update({
        where: { id: allocation.id },
        data: { reversalStatus: "REVERSED", stripeReversalId: reversal.id, failureReason: null }
      });
      reversals.set(allocation.id, { status: "REVERSED", reversalId: reversal.id });
    } catch (error) {
      const failure = error instanceof Error ? error.message.slice(0, 1000) : "Stripe transfer reversal failed.";
      await prisma.deliveryDisputeRefundAllocation.update({
        where: { id: allocation.id },
        data: { reversalStatus: "FAILED", failureReason: failure }
      });
      reversals.set(allocation.id, { status: "FAILED", failure });
    }
  }
  if ([...reversals.values()].some((reversal) => reversal.status === "PROCESSING")) {
    throw new Error("A vendor transfer reversal is still processing.");
  }

  const settled = await prisma.$transaction(async (transaction) => {
    await settleAffiliateDeliveryRefund(transaction, refund.id);
    const customerMarker = await transaction.financialLedgerEntry.createMany({
      data: [{
        orderId: refund.dispute.orderId,
        userId: refund.dispute.customerId,
        accountType: "CUSTOMER",
        type: "REFUND",
        amount: refund.amount,
        currency: refund.dispute.order.currency,
        description: `Delivery dispute refund for ${refund.dispute.order.orderNumber}`,
        idempotencyKey: `delivery-refund-customer-${refund.id}`,
        stripeObjectId: refund.stripeRefundId
      }],
      skipDuplicates: true
    });
    if (customerMarker.count) {
      await transaction.financialLedgerEntry.create({
        data: {
          orderId: refund.dispute.orderId,
          accountType: "MARKETPLACE",
          type: "REFUND",
          amount: new Prisma.Decimal(refund.amount).negated(),
          currency: refund.dispute.order.currency,
          description: `Delivery dispute customer refund for ${refund.dispute.order.orderNumber}`,
          idempotencyKey: `delivery-refund-marketplace-${refund.id}`,
          stripeObjectId: refund.stripeRefundId
        }
      });
    }
    for (const allocation of refund.allocations) {
      if (!allocation.vendorId) continue;
      const reversal = reversals.get(allocation.id);
      const vendorAmount = new Prisma.Decimal(allocation.vendorAmount);
      const transferAmount = new Prisma.Decimal(allocation.transferAmount);
      const commissionAmount = new Prisma.Decimal(allocation.commissionAmount);
      const vendorRefundMarker = vendorAmount.greaterThan(0)
        ? await transaction.financialLedgerEntry.createMany({
          data: [{
            orderId: refund.dispute.orderId,
            vendorId: allocation.vendorId,
            accountType: "VENDOR",
            type: "REFUND",
            amount: vendorAmount.negated(),
            currency: refund.dispute.order.currency,
            description: `Vendor share of delivery dispute refund for ${refund.dispute.order.orderNumber}`,
            idempotencyKey: `delivery-refund-vendor-${allocation.id}`,
            stripeObjectId: refund.stripeRefundId
          }],
          skipDuplicates: true
        })
        : { count: 0 };
      if (vendorAmount.greaterThan(0)) {
        const payout = await transaction.vendorPayout.findUnique({
          where: { vendorId_orderId: { vendorId: allocation.vendorId, orderId: refund.dispute.orderId } },
          select: { id: true, amount: true, status: true }
        });
        await logPayout(transaction, {
          idempotencyKey: `refunded-delivery-${allocation.id}`,
          action: "REFUNDED",
          payoutId: payout?.id ?? null, orderId: refund.dispute.orderId, vendorId: allocation.vendorId,
          fromStatus: payout?.status ?? null, amount: vendorAmount, transactionId: refund.stripeRefundId ?? null,
          message: `Delivery dispute refund for ${refund.dispute.order.orderNumber}: vendor share −${vendorAmount.toFixed(2)}.`
        });
        const wallet = await transaction.vendorWallet.findUnique({
          where: { vendorId: allocation.vendorId },
          select: { pendingBalance: true, availableBalance: true, paidBalance: true, recoveryBalance: true }
        });
        if (reversal?.status === "REVERSED") {
          const priorRecovery = await transaction.financialLedgerEntry.findUnique({
            where: { idempotencyKey: `delivery-refund-recovery-${allocation.id}` },
            select: { id: true }
          });
          const reversalMarker = await transaction.financialLedgerEntry.createMany({
            data: [{
              orderId: refund.dispute.orderId,
              vendorId: allocation.vendorId,
              accountType: "VENDOR",
              type: "PAYOUT",
              amount: transferAmount,
              currency: refund.dispute.order.currency,
              description: `Delivery dispute transfer reversal for ${refund.dispute.order.orderNumber}`,
              idempotencyKey: `delivery-refund-payout-reversal-${allocation.id}`,
              stripeObjectId: reversal.reversalId
            }],
            skipDuplicates: true
          });
          if (reversalMarker.count) {
            const paidReduction = Prisma.Decimal.min(wallet?.paidBalance ?? new Prisma.Decimal(0), transferAmount);
            const recoveryReduction = priorRecovery
              ? Prisma.Decimal.min(wallet?.recoveryBalance ?? new Prisma.Decimal(0), transferAmount)
              : new Prisma.Decimal(0);
            const retainedRecovery = priorRecovery
              ? new Prisma.Decimal(0)
              : Prisma.Decimal.max(new Prisma.Decimal(0), vendorAmount.sub(transferAmount));
            await transaction.vendorWallet.upsert({
              where: { vendorId: allocation.vendorId },
              update: {
                paidBalance: { decrement: paidReduction },
                recoveryBalance: { decrement: recoveryReduction, increment: retainedRecovery }
              },
              create: { vendorId: allocation.vendorId, recoveryBalance: retainedRecovery }
            });
            if (payout) {
              const remainder = Prisma.Decimal.max(new Prisma.Decimal(0), payout.amount.sub(transferAmount));
              await transaction.vendorPayout.update({
                where: { id: payout.id },
                data: { amount: remainder, status: remainder.isZero() ? "REVERSED" : "PARTIALLY_REVERSED" }
              });
            }
          }
        } else if (!allocation.stripeTransferId && vendorRefundMarker.count && payout && ["HELD", "READY", "FAILED", "WALLET_ERROR"].includes(payout.status)) {
          const balanceField = payout.status === "HELD" ? "pendingBalance" : "availableBalance";
          const currentBalance = wallet?.[balanceField] ?? new Prisma.Decimal(0);
          const deduction = Prisma.Decimal.min(currentBalance, transferAmount);
          const shortfall = vendorAmount.sub(deduction);
          if (deduction.greaterThan(0)) {
            await transaction.vendorWallet.update({
              where: { vendorId: allocation.vendorId },
              data: { [balanceField]: { decrement: deduction } }
            });
          }
          if (shortfall.greaterThan(0)) {
            await transaction.vendorWallet.upsert({
              where: { vendorId: allocation.vendorId },
              update: { recoveryBalance: { increment: shortfall } },
              create: { vendorId: allocation.vendorId, recoveryBalance: shortfall }
            });
          }
          const remainder = Prisma.Decimal.max(new Prisma.Decimal(0), payout.amount.sub(transferAmount));
          await transaction.vendorPayout.update({
            where: { id: payout.id },
            data: { amount: remainder, status: remainder.isZero() ? "NO_PAYOUT_DUE" : payout.status }
          });
        } else if (!allocation.stripeTransferId && vendorRefundMarker.count) {
          const recoveryMarker = await transaction.financialLedgerEntry.createMany({
            data: [{
              orderId: refund.dispute.orderId,
              vendorId: allocation.vendorId,
              accountType: "VENDOR",
              type: "ADJUSTMENT",
              amount: vendorAmount.negated(),
              currency: refund.dispute.order.currency,
              description: `Recovery balance created for delivery dispute refund on ${refund.dispute.order.orderNumber}`,
              idempotencyKey: `delivery-refund-recovery-${allocation.id}`,
              stripeObjectId: refund.stripeRefundId
            }],
            skipDuplicates: true
          });
          if (recoveryMarker.count) {
            await transaction.vendorWallet.upsert({
              where: { vendorId: allocation.vendorId },
              update: { recoveryBalance: { increment: vendorAmount } },
              create: { vendorId: allocation.vendorId, recoveryBalance: vendorAmount }
            });
          }
        }
        if (allocation.stripeTransferId && reversal?.status !== "REVERSED" && vendorRefundMarker.count) {
          const recoveryMarker = await transaction.financialLedgerEntry.createMany({
            data: [{
              orderId: refund.dispute.orderId,
              vendorId: allocation.vendorId,
              accountType: "VENDOR",
              type: "ADJUSTMENT",
              amount: vendorAmount.negated(),
              currency: refund.dispute.order.currency,
              description: `Recovery balance created after transfer reversal failure for ${refund.dispute.order.orderNumber}`,
              idempotencyKey: `delivery-refund-recovery-${allocation.id}`,
              stripeObjectId: refund.stripeRefundId
            }],
            skipDuplicates: true
          });
          if (recoveryMarker.count) {
            await transaction.vendorWallet.upsert({
              where: { vendorId: allocation.vendorId },
              update: { recoveryBalance: { increment: vendorAmount } },
              create: { vendorId: allocation.vendorId, recoveryBalance: vendorAmount }
            });
          }
        }
        if (vendorRefundMarker.count) {
          await transaction.vendorWallet.upsert({
            where: { vendorId: allocation.vendorId },
            update: { refundDeductions: { increment: vendorAmount } },
            create: { vendorId: allocation.vendorId, refundDeductions: vendorAmount }
          });
        }
      }
      if (commissionAmount.greaterThan(0)) {
        const commissionMarker = await transaction.financialLedgerEntry.createMany({
          data: [{
            orderId: refund.dispute.orderId,
            vendorId: allocation.vendorId,
            accountType: "MARKETPLACE",
            type: "COMMISSION_REVERSAL",
            amount: commissionAmount.negated(),
            currency: refund.dispute.order.currency,
            description: `Commission reversal for delivery dispute ${refund.dispute.order.orderNumber}`,
            idempotencyKey: `delivery-refund-commission-${allocation.id}`,
            stripeObjectId: refund.stripeRefundId
          }],
          skipDuplicates: true
        });
        if (commissionMarker.count) {
          await transaction.vendorWallet.upsert({
            where: { vendorId: allocation.vendorId },
            update: { commissionDeductions: { increment: commissionAmount } },
            create: { vendorId: allocation.vendorId, commissionDeductions: commissionAmount }
          });
        }
      }
    }
    await transaction.deliveryDisputeRefund.update({
      where: { id: refund.id },
      data: { status: "succeeded", failureReason: null }
    });
    await transaction.order.update({
      where: { id: refund.dispute.orderId },
      data: { status: "REFUNDED", paymentStatus: "REFUNDED" }
    });
    await transaction.deliveryDispute.update({
      where: { id: refund.disputeId },
      data: { status: "CLOSED", resolution: "Customer fully refunded through Stripe.", resolvedAt: new Date() }
    });
    await transaction.deliveryDisputeAudit.create({
      data: { disputeId: refund.disputeId, action: "DELIVERY_DISPUTE_REFUND_SETTLED", details: { amount: refund.amount.toString() } }
    });
    return customerMarker.count === 1;
  });

  if (settled) {
    const vendorIds = refund.allocations.flatMap((allocation) => allocation.vendorId ? [allocation.vendorId] : []);
    const vendors = await prisma.vendor.findMany({ where: { id: { in: vendorIds } }, select: { userId: true } });
    await prisma.notification.createMany({
      data: [
        { userId: refund.dispute.customerId, orderId: refund.dispute.orderId, href: `/orders/${refund.dispute.orderId}`, type: "REFUND_SENT" as const, title: "Delivery dispute refund sent", message: `Your full refund for order ${refund.dispute.order.orderNumber} has been sent.` },
        ...vendors.map(({ userId }) => ({ userId, orderId: refund.dispute.orderId, href: `/vendor/orders/${refund.dispute.orderId}`, title: "Delivery dispute refund processed", message: `A delivery dispute refund was processed for order ${refund.dispute.order.orderNumber}. Any transfer shortfall was recorded for recovery.` }))
      ]
    });
    notifyCustomer(refund.dispute.customerId, { orderId: refund.dispute.orderId, subject: "Your refund was sent", message: `Your full refund of ${refund.amount.toFixed(2)} for order ${refund.dispute.order.orderNumber} has been sent. It can take 5–10 business days to appear.`, url: `/orders/${refund.dispute.orderId}`, emailType: "CUSTOMER_REFUND" });
  }
  if ([...reversals.values()].some((reversal) => reversal.status === "FAILED")) {
    await notifyAdmins("Delivery dispute transfer reversal failed", `A vendor transfer reversal failed for delivery dispute ${refund.disputeId}. The amount was added to vendor recovery balances.`);
  }
  return { settled };
}
