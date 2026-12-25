import Stripe from "stripe";
import { recordOrderConversion } from "@/lib/analytics";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { notifyAdmins, notifyReturnParties, recordPaidOrderLedger, settleSuccessfulReturnRefund } from "@/lib/return-workflow";
import { settleDeliveryDisputeRefund } from "@/lib/delivery-dispute-workflow";
import { processCustomerOrderEmailDeliveries } from "@/lib/customer-order-emails";
import { processVendorOrderEmailDeliveries } from "@/lib/vendor-order-emails";
import { notifyStaffOfOrder } from "@/lib/staff-order-notifications";
import { syncConnectedVendorAccount } from "@/lib/stripe-connect";
import { syncAffiliateStripeAccount } from "@/lib/affiliate-stripe-connect";
import { handleAffiliateTransferEvent } from "@/lib/affiliate-payout";
import { accrueAffiliateOrder } from "@/lib/affiliate-accrual";
import { reconcileLostAffiliateDispute } from "@/lib/affiliate-charge-dispute";
import { lockMarketingCart, recoverMarketingCartRevision } from "@/lib/marketing-cart-revisions";
import { recordOrderEarnings, stripePaymentMethodDetail } from "@/lib/payout-management";
import { noPayoutVendorIds } from "@/lib/cj/payout-guard";
import { onOrderPaidForCj } from "@/lib/cj/runtime";
import { onOrderReadyForDropbazar } from "@/lib/dropbazar/runtime";
import { ADMIN_ROLES } from "@/lib/admin-roles";
import { MARKET_CURRENCY } from "@/lib/market";
import { VENDOR_PAYABLE_ITEM } from "@/lib/supplier-payout";

async function recordConnectedAccount(account: Stripe.Account) {
  await syncConnectedVendorAccount(account);
  await syncAffiliateStripeAccount(prisma, account);
}

async function recordTransfer(transfer: Stripe.Transfer, reversed = false) {
  if (transfer.metadata.affiliatePayoutId) {
    await handleAffiliateTransferEvent(prisma, transfer);
    return;
  }
  const orderId = transfer.metadata.orderId;
  const vendorId = transfer.metadata.vendorId;
  if (!orderId || !vendorId) return;
  const status = reversed
    ? transfer.amount_reversed >= transfer.amount ? "REVERSED" : "PARTIALLY_REVERSED"
    : "SUCCEEDED";
  await prisma.vendorPayout.updateMany({
    where: { orderId, vendorId },
    data: { stripeTransferId: transfer.id, transferStatus: status, ...(reversed ? {} : { status: "TRANSFERRED" }) }
  });
}

async function recordConnectedPayout(event: Stripe.Event) {
  if (!event.account || !event.type.startsWith("payout.")) return;
  const payout = event.data.object as Stripe.Payout;
  const vendor = await prisma.vendor.findUnique({
    where: { stripeAccountId: event.account },
    select: { id: true, userId: true }
  });
  const status = event.type.slice("payout.".length);
  await prisma.stripeBankPayout.upsert({
    where: { stripePayoutId: payout.id },
    update: {
      status,
      failureCode: payout.failure_code,
      failureMessage: payout.failure_message,
      arrivalDate: payout.arrival_date ? new Date(payout.arrival_date * 1000) : null
    },
    create: {
      stripePayoutId: payout.id,
      vendorId: vendor?.id,
      amount: new Prisma.Decimal((payout.amount / 100).toFixed(2)),
      currency: payout.currency.toUpperCase(),
      status,
      failureCode: payout.failure_code,
      failureMessage: payout.failure_message,
      arrivalDate: payout.arrival_date ? new Date(payout.arrival_date * 1000) : null
    }
  });
  if (status === "failed") {
    if (vendor) {
      await prisma.notification.create({
        data: { userId: vendor.userId, title: "Stripe bank payout failed", message: `Stripe reported a failed bank payout of ${payout.currency.toUpperCase()} ${(payout.amount / 100).toFixed(2)}. Update your payout details in Stripe.` }
      });
    }
    await notifyAdmins("Stripe bank payout failed", `Connected-account payout ${payout.id} failed${vendor ? ` for vendor ${vendor.id}` : ""}: ${payout.failure_message ?? payout.failure_code ?? "No failure reason supplied."}`);
  }
}

async function recordChargeDispute(dispute: Stripe.Dispute, closed = false) {
  const paymentIntentId = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id ?? null;
  const order = paymentIntentId
    ? await prisma.order.findUnique({ where: { stripePaymentIntentId: paymentIntentId }, select: { id: true } })
    : null;
  await prisma.$transaction(async (transaction) => {
    if (order) {
      await transaction.$queryRaw`SELECT "id" FROM "OrderItem" WHERE "orderId" = ${order.id} ORDER BY "id" FOR UPDATE`;
    }
    await transaction.stripeChargeDispute.upsert({
      where: { stripeDisputeId: dispute.id },
      update: {
        stripeChargeId: typeof dispute.charge === "string" ? dispute.charge : dispute.charge.id,
        stripePaymentIntentId: paymentIntentId,
        orderId: order?.id ?? null,
        amount: new Prisma.Decimal((dispute.amount / 100).toFixed(2)),
        currency: dispute.currency.toUpperCase(),
        reason: dispute.reason,
        status: dispute.status,
        evidenceDueAt: dispute.evidence_details?.due_by ? new Date(dispute.evidence_details.due_by * 1000) : null,
        ...(closed ? { closedAt: new Date() } : {})
      },
      create: {
        stripeDisputeId: dispute.id,
        stripeChargeId: typeof dispute.charge === "string" ? dispute.charge : dispute.charge.id,
        stripePaymentIntentId: paymentIntentId,
        orderId: order?.id,
        amount: new Prisma.Decimal((dispute.amount / 100).toFixed(2)),
        currency: dispute.currency.toUpperCase(),
        reason: dispute.reason,
        status: dispute.status,
        evidenceDueAt: dispute.evidence_details?.due_by ? new Date(dispute.evidence_details.due_by * 1000) : null,
        closedAt: closed ? new Date() : null
      }
    });
  });
  if (dispute.status === "lost" && order) await reconcileLostAffiliateDispute(prisma, dispute.id);
  if (dispute.status !== "won" && dispute.status !== "lost" && dispute.status !== "warning_closed") {
    await notifyAdmins("Stripe charge dispute opened", `Charge dispute ${dispute.id} (${dispute.reason}) for ${dispute.currency.toUpperCase()} ${(dispute.amount / 100).toFixed(2)} requires review.`);
  }
}

async function releaseExpiredOrder(session: Stripe.Checkout.Session, paymentFailed = false) {
  const orderId = session.metadata?.orderId;
  if (!orderId) throw new Error("Expired Checkout session is missing its order reference.");
  await prisma.$transaction(async (transaction) => {
    const order = await transaction.order.findUnique({ where: { id: orderId }, select: { id: true, userId: true, orderNumber: true, paymentStatus: true } });
    if (!order || order.paymentStatus !== "PENDING") return;
    const cancelled = await transaction.order.updateMany({
      where: { id: order.id, status: "PENDING", paymentStatus: "PENDING" },
      data: { status: "CANCELLED", ...(paymentFailed ? { paymentStatus: "FAILED" as const } : {}) }
    });
    if (cancelled.count !== 1) return;
    const items = await transaction.orderItem.findMany({ where: { orderId }, select: { productId: true, productVariantId: true, quantity: true } });
    for (const item of items) {
      if (item.productVariantId) {
        await transaction.productVariant.update({ where: { id: item.productVariantId }, data: { stock: { increment: item.quantity } } });
      }
      await transaction.product.update({ where: { id: item.productId }, data: { stock: { increment: item.quantity } } });
    }
    await transaction.notification.create({
      data: { userId: order.userId, title: "Checkout expired", message: `Payment for order ${order.orderNumber} was not completed. Your items are available again.` }
    });
  });
}

async function completePaidOrder(session: Stripe.Checkout.Session) {
  const orderId = session.metadata?.orderId;
  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!orderId || !paymentIntentId) throw new Error("Paid Checkout session is missing its order or payment reference.");

  const transition = await prisma.$transaction(async (transaction) => {
    const order = await transaction.order.findUnique({
      where: { id: orderId },
      select: { id: true, userId: true, orderNumber: true, total: true, status: true, paymentStatus: true, paymentMethod: true, marketingCartRevisionId: true, affiliateAccountingEnabled: true }
    });
    if (!order) throw new Error("Paid Checkout session references an unknown order.");
    // Cash on Delivery orders become paid only through a confirmed courier settlement (cod-settlement.ts).
    if (order.paymentMethod === "CASH_ON_DELIVERY") throw new Error(`Order ${order.orderNumber} is Cash on Delivery: a card payment cannot mark it paid.`);
    await lockMarketingCart(transaction, order.userId);
    if (session.amount_total !== Math.round(Number(order.total) * 100)) {
      throw new Error("Paid Checkout amount does not match the recorded order total.");
    }
    if (order.status === "CANCELLED" && order.paymentStatus !== "PAID") {
      throw new Error("A cancelled order cannot receive a payment.");
    }
    const updated = await transaction.order.updateMany({
      where: { id: order.id, paymentStatus: { not: "PAID" } },
      // Same payment fields as PayPal/Venmo orders: provider, transaction id and paid time.
      data: { paymentStatus: "PAID", status: "PAID", stripePaymentIntentId: paymentIntentId, paymentProvider: "STRIPE", paymentTransactionId: paymentIntentId, paidAt: new Date() }
    });
    if (updated.count === 1) {
      if (order.affiliateAccountingEnabled) await accrueAffiliateOrder(transaction, order.id);
      if (order.marketingCartRevisionId) {
        await recoverMarketingCartRevision(transaction, order.userId, order.marketingCartRevisionId);
      }
      await transaction.customerOrderEmailDelivery.createMany({
        data: [{ orderId: order.id }],
        skipDuplicates: true
      });
      await transaction.notification.create({
        data: { userId: order.userId, title: "Payment received", message: `Payment for order ${order.orderNumber} was received.`, type: "PAYMENT_RECEIVED" }
      });
      const orderItems = await transaction.orderItem.findMany({
        where: { orderId: order.id, vendorId: { not: null } },
        select: { vendorId: true, productName: true, quantity: true, vendor: { select: { id: true, userId: true } } }
      });
      const vendorLines = new Map<string, { userId: string; items: Array<{ productName: string; quantity: number }> }>();
      for (const item of orderItems) {
        if (!item.vendor) continue;
        const vendorLinesForOrder = vendorLines.get(item.vendor.id) ?? { userId: item.vendor.userId, items: [] };
        vendorLinesForOrder.items.push({ productName: item.productName, quantity: item.quantity });
        vendorLines.set(item.vendor.id, vendorLinesForOrder);
      }
      for (const vendorOrder of vendorLines.values()) {
        await transaction.notification.create({
          data: {
            userId: vendorOrder.userId,
            orderId: order.id,
            href: `/vendor/orders/${order.id}`,
            title: "New order received",
            message: `Order ${order.orderNumber}: ${vendorOrder.items.map((item) => `${item.productName} × ${item.quantity}`).join(", ")}.`,
            type: "NEW_ORDER"
          }
        });
      }
      if (vendorLines.size) {
        await transaction.vendorOrderEmailDelivery.createMany({
          data: [...vendorLines.keys()].map((vendorId) => ({ orderId: order.id, vendorId })),
          skipDuplicates: true
        });
      }
    }
    return { orderId: order.id, orderNumber: order.orderNumber };
  });

  const customerEmailResult = await processCustomerOrderEmailDeliveries(transition.orderId);
  if (customerEmailResult.failed) {
    console.error("Customer order confirmation email is queued for retry.", { orderId: transition.orderId, failed: customerEmailResult.failed });
  }
  const emailResult = await processVendorOrderEmailDeliveries(transition.orderId);
  try {
    await notifyStaffOfOrder(transition.orderId);
  } catch (error) {
    console.error("Staff order notification is queued for retry.", { orderId: transition.orderId, error });
  }
  await recordOrderConversion(transition.orderId);
  if (emailResult.failed) throw new Error(`${emailResult.failed} vendor order email(s) could not be delivered.`);

  const items = await prisma.orderItem.findMany({
    // The GramerBazaar Official Store (CJ products) gets no vendor payout.
    where: { orderId: transition.orderId, vendorId: { not: null, notIn: await noPayoutVendorIds() }, vendorEarnings: { gt: 0 }, ...VENDOR_PAYABLE_ITEM },
    include: { vendor: { select: { id: true, userId: true } } }
  });
  await recordPaidOrderLedger(transition.orderId, paymentIntentId);
  // Shipping collected for a vendor's items is paid to that vendor (no commission on shipping).
  const shippingAllocations = await prisma.vendorShippingAllocation.findMany({
    where: { orderId: transition.orderId },
    select: { vendorId: true, shippingCost: true }
  });
  const shippingByVendor = new Map<string, number>();
  for (const allocation of shippingAllocations) {
    shippingByVendor.set(allocation.vendorId, (shippingByVendor.get(allocation.vendorId) ?? 0) + Number(allocation.shippingCost));
  }
  const earnings = new Map<string, { amount: number; shipping: number; userId: string }>();
  for (const item of items) {
    if (!item.vendor) continue;
    const shipping = shippingByVendor.get(item.vendor.id) ?? 0;
    const payout = earnings.get(item.vendor.id) ?? { amount: shipping, shipping, userId: item.vendor.userId };
    payout.amount += Number(item.vendorEarnings);
    earnings.set(item.vendor.id, payout);
  }
  for (const [vendorId, payout] of earnings) {
    await prisma.$transaction(async (transaction) => {
      const current = await transaction.vendorPayout.findUnique({
        where: { vendorId_orderId: { vendorId, orderId: transition.orderId } },
        select: { id: true }
      });
      if (current) return;
      const amount = new Prisma.Decimal(payout.amount.toFixed(2));
      const wallet = await transaction.vendorWallet.findUnique({
        where: { vendorId },
        select: { recoveryBalance: true }
      });
      const recovered = Prisma.Decimal.min(wallet?.recoveryBalance ?? new Prisma.Decimal(0), amount);
      const payable = amount.sub(recovered);
      await transaction.vendorPayout.create({
        data: {
          vendorId,
          orderId: transition.orderId,
          amount: payable,
          currency: MARKET_CURRENCY,
          status: payable.isZero() ? "NO_PAYOUT_DUE" : "HELD",
          idempotencyKey: `payout-${transition.orderId}-${vendorId}`,
          shippingAmount: new Prisma.Decimal(payout.shipping.toFixed(2))
        }
      });
      if (wallet) {
        const walletUpdated = await transaction.vendorWallet.updateMany({
          where: { vendorId, recoveryBalance: wallet.recoveryBalance },
          data: {
            pendingBalance: { increment: payable },
            recoveryBalance: { decrement: recovered },
            recoveredAmount: { increment: recovered }
          }
        });
        if (walletUpdated.count !== 1) throw new Error("Vendor recovery balance changed during the sale allocation; retry the payment webhook.");
      } else {
        await transaction.vendorWallet.create({ data: { vendorId, pendingBalance: payable } });
      }
      if (recovered.greaterThan(0)) {
        await transaction.financialLedgerEntry.create({
          data: {
            orderId: transition.orderId,
            vendorId,
            accountType: "VENDOR",
            type: "ADJUSTMENT",
            amount: recovered.negated(),
            currency: MARKET_CURRENCY,
            description: `Recovery balance offset from earnings for order ${transition.orderNumber}`,
            idempotencyKey: `recovery-offset-sale-${transition.orderId}-${vendorId}`
          }
        });
      }
      await transaction.notification.create({
        data: {
          userId: payout.userId,
          title: recovered.greaterThan(0) && payable.isZero() ? "Earnings applied to recovery balance" : "Order received",
          message: recovered.greaterThan(0)
            ? `${transition.orderNumber}: ${recovered.toFixed(2)} was applied to your outstanding recovery balance. ${payable.toFixed(2)} remains held for normal payout processing.`
            : `A customer paid for order ${transition.orderNumber}. Your earnings are held until delivery acceptance and the return window ends.`
        }
      });
    });
  }

  // Payout management: which wallet was used (card / Apple Pay / Google Pay / Link) and the
  // per-vendor earnings + commission records. Both are idempotent.
  try {
    const detail = await stripePaymentMethodDetail(getStripe(), paymentIntentId);
    if (detail) await prisma.order.updateMany({ where: { id: transition.orderId, paymentMethodDetail: null }, data: { paymentMethodDetail: detail } });
  } catch (error) {
    console.error("Could not read the Stripe payment method type.", { orderId: transition.orderId, error });
  }
  await recordOrderEarnings(transition.orderId);
  // CJ fulfillment: queue the unpaid CJ order for admin approval. Never throws.
  await onOrderPaidForCj(transition.orderId);
  await onOrderReadyForDropbazar(transition.orderId);
}

/** Keep the latest rejected delivery for Admin → Payments health (no secrets). */
function recordWebhookRejection(reason: string) {
  const value = JSON.stringify({ at: new Date().toISOString(), reason: reason.slice(0, 500) });
  void prisma.siteSetting.upsert({
    where: { key: "stripe_webhook_last_rejection" },
    update: { value },
    create: { key: "stripe_webhook_last_rejection", value }
  }).catch(() => undefined);
}

/**
 * Signing secrets this endpoint accepts. Stripe gives every event destination its own secret:
 *   STRIPE_WEBHOOK_SECRET          destination for "Your account" events (checkout, refunds, disputes, transfers)
 *   STRIPE_CONNECT_WEBHOOK_SECRET  optional destination for "Connected accounts" events (account.updated, payouts)
 */
function webhookSecrets() {
  return [process.env.STRIPE_WEBHOOK_SECRET, process.env.STRIPE_CONNECT_WEBHOOK_SECRET]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));
}

export async function POST(request: Request) {
  const secrets = webhookSecrets();
  const signature = request.headers.get("stripe-signature");
  if (!secrets.length) {
    recordWebhookRejection("STRIPE_WEBHOOK_SECRET is not set in this deployment.");
    return NextResponse.json({ error: "Stripe webhook is not configured." }, { status: 503 });
  }
  if (!signature) {
    recordWebhookRejection("Request without a Stripe-Signature header (not sent by Stripe).");
    return NextResponse.json({ error: "Missing Stripe-Signature header." }, { status: 400 });
  }

  const payload = await request.text();
  let event: Stripe.Event | null = null;
  let verificationError: unknown = null;
  const stripe = getStripe();
  for (const secret of secrets) {
    try {
      event = stripe.webhooks.constructEvent(payload, signature, secret);
      break;
    } catch (error) {
      verificationError = error;
    }
  }
  if (!event) {
    console.error("Stripe webhook signature verification failed.", verificationError);
    recordWebhookRejection(`Signature verification failed: ${verificationError instanceof Error ? verificationError.message : "unknown error"} — STRIPE_WEBHOOK_SECRET must be the signing secret of the destination that points to /api/stripe/webhook.`);
    return NextResponse.json({ error: "Invalid Stripe webhook signature." }, { status: 400 });
  }

  try {
    const previous = await prisma.stripeWebhookEvent.findUnique({ where: { id: event.id }, select: { status: true } });
    if (previous?.status === "PROCESSED" || previous?.status === "IGNORED") return NextResponse.json({ received: true });
    await prisma.stripeWebhookEvent.upsert({
      where: { id: event.id },
      update: { type: event.type, status: "PROCESSING", lastError: null },
      create: { id: event.id, type: event.type, status: "PROCESSING" }
    });

    // Checkout sessions without our orderId metadata are not marketplace orders: Stripe CLI / dashboard
    // test events, or payments from the WordPress classifieds site on the same Stripe account.
    // Acknowledge them (200) so Stripe does not retry, and record them as IGNORED.
    if (event.type.startsWith("checkout.session.") && !(event.data.object as Stripe.Checkout.Session).metadata?.orderId) {
      await prisma.stripeWebhookEvent.update({
        where: { id: event.id },
        data: { status: "IGNORED", processedAt: new Date(), lastError: "No GramerBazaar orderId in session metadata (test event or another site)." }
      });
      return NextResponse.json({ received: true, ignored: true });
    }
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === "paid") await completePaidOrder(session);
    } else if (event.type === "checkout.session.async_payment_succeeded") {
      await completePaidOrder(event.data.object as Stripe.Checkout.Session);
    } else if (event.type === "checkout.session.expired") {
      await releaseExpiredOrder(event.data.object as Stripe.Checkout.Session);
    } else if (event.type === "checkout.session.async_payment_failed") {
      await releaseExpiredOrder(event.data.object as Stripe.Checkout.Session, true);
    } else if (event.type === "account.updated") {
      await recordConnectedAccount(event.data.object as Stripe.Account);
    } else if (event.type === "account.external_account.created" || event.type === "account.external_account.updated" || event.type === "account.external_account.deleted") {
      if (event.account) await recordConnectedAccount(await stripe.accounts.retrieve(event.account));
    } else if (event.type === "transfer.created" || event.type === "transfer.updated") {
      await recordTransfer(event.data.object as Stripe.Transfer);
    } else if (event.type === "transfer.reversed") {
      await recordTransfer(event.data.object as Stripe.Transfer, true);
    } else if (event.type.startsWith("payout.")) {
      await recordConnectedPayout(event);
    } else if (event.type === "charge.dispute.created" || event.type === "charge.dispute.updated") {
      await recordChargeDispute(await stripe.disputes.retrieve((event.data.object as Stripe.Dispute).id));
    } else if (event.type === "charge.dispute.closed") {
      await recordChargeDispute(await stripe.disputes.retrieve((event.data.object as Stripe.Dispute).id), true);
    } else if (event.type === "refund.updated" || event.type === "refund.created") {
      const refund = event.data.object as Stripe.Refund;
      const disputeRefundId = refund.metadata?.deliveryDisputeRefundId;
      const disputeRefund = await prisma.deliveryDisputeRefund.findFirst({
        where: {
          OR: [
            { stripeRefundId: refund.id },
            ...(disputeRefundId ? [{ id: disputeRefundId }] : [])
          ]
        },
        select: { id: true, disputeId: true }
      });
      if (disputeRefund) {
        if (refund.status === "succeeded") {
          await prisma.deliveryDisputeRefund.update({
            where: { id: disputeRefund.id },
            data: { stripeRefundId: refund.id, status: "succeeded", failureReason: null }
          });
          await settleDeliveryDisputeRefund(disputeRefund.id, stripe);
        } else if (refund.status === "failed" || refund.status === "canceled") {
          await prisma.deliveryDisputeRefund.update({
            where: { id: disputeRefund.id },
            data: { stripeRefundId: refund.id, status: refund.status, failureReason: refund.failure_reason ?? "Stripe declined the refund." }
          });
          await prisma.deliveryDispute.update({
            where: { id: disputeRefund.disputeId },
            data: { status: "UNDER_REVIEW", resolution: "Stripe refund failed; administrator review is required." }
          });
          await prisma.deliveryDisputeAudit.create({
            data: {
              disputeId: disputeRefund.disputeId,
              action: "STRIPE_REFUND_FAILED",
              details: { refundId: refund.id, reason: refund.failure_reason ?? "Stripe declined the refund." }
            }
          });
          await notifyAdmins("Delivery dispute refund failed", `Stripe refund ${refund.id} failed for delivery dispute ${disputeRefund.disputeId}.`);
        } else {
          await prisma.deliveryDisputeRefund.update({
            where: { id: disputeRefund.id },
            data: { stripeRefundId: refund.id, status: refund.status ?? "pending" }
          });
        }
      } else {
      const refundCaseId = refund.metadata?.caseId;
      const refundRecordId = refund.metadata?.refundRecordId;
      const record = await prisma.stripeRefundRecord.findFirst({
        where: {
          OR: [
            { stripeRefundId: refund.id },
            ...(refundRecordId ? [{ id: refundRecordId }] : []),
            ...(refundCaseId ? [{ caseId: refundCaseId, status: { in: ["requested", "pending", "processing"] } }] : [])
          ]
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, caseId: true, status: true }
      });
      if (!record) throw new Error(`Stripe refund ${refund.id} has no matching return-case refund record.`);
      if (refund.status === "succeeded") {
        await prisma.stripeRefundRecord.update({
          where: { id: record.id },
          data: { stripeRefundId: refund.id, status: "succeeded", failureReason: null }
        });
        await settleSuccessfulReturnRefund(record.id, stripe);
      } else if (refund.status === "failed" || refund.status === "canceled") {
        await prisma.stripeRefundRecord.update({
          where: { id: record.id },
          data: { stripeRefundId: refund.id, status: refund.status, failureReason: refund.failure_reason ?? "Stripe declined the refund." }
        });
        await prisma.returnCase.update({
          where: { id: record.caseId },
          data: { status: "RETURN_RECEIVED" }
        });
        await prisma.returnCaseAudit.create({
          data: {
            caseId: record.caseId,
            action: "REFUND_FAILED",
            details: { refundId: refund.id, reason: refund.failure_reason ?? "Stripe declined the refund." }
          }
        });
        await notifyReturnParties(record.caseId, "Refund could not be completed", "The payment provider did not complete this refund. The marketplace team has been notified.");
        const admins = await prisma.user.findMany({ where: { role: { in: [...ADMIN_ROLES] }, isActive: true }, select: { id: true } });
        if (admins.length) {
          await prisma.notification.createMany({
            data: admins.map(({ id }) => ({
              userId: id,
              title: "Refund failed",
              message: `Stripe refund ${refund.id} failed for return case ${record.caseId}.`
            }))
          });
        }
      } else {
        await prisma.stripeRefundRecord.update({
          where: { id: record.id },
          data: { stripeRefundId: refund.id, status: refund.status ?? "pending" }
        });
      }
      }
    }

    await prisma.stripeWebhookEvent.update({
      where: { id: event.id },
      data: { status: "PROCESSED", processedAt: new Date(), lastError: null }
    });
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Stripe webhook processing failed.", error);
    await prisma.stripeWebhookEvent.upsert({
      where: { id: event.id },
      update: { status: "FAILED", lastError: error instanceof Error ? error.message.slice(0, 1000) : "Unknown webhook processing error." },
      create: { id: event.id, type: event.type, status: "FAILED", lastError: error instanceof Error ? error.message.slice(0, 1000) : "Unknown webhook processing error." }
    });
    return NextResponse.json({ error: "Stripe webhook processing failed and will be retried." }, { status: 500 });
  }
}
