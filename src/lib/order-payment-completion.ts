/**
 * Provider-agnostic order payment transitions for PayPal and Venmo.
 *
 * The Stripe webhook keeps its own (unchanged) implementation of the same side-effects.
 * This module mirrors it for non-Stripe providers: an order becomes PAID only here, and only
 * from a server-verified provider capture (never from a browser redirect).
 */
import { recordOrderConversion } from "@/lib/analytics";
import { Prisma, type PaymentProvider } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { lockMarketingCart, recoverMarketingCartRevision } from "@/lib/marketing-cart-revisions";
import { recordPaidOrderLedger } from "@/lib/return-workflow";
import { processCustomerOrderEmailDeliveries } from "@/lib/customer-order-emails";
import { processVendorOrderEmailDeliveries } from "@/lib/vendor-order-emails";
import { notifyStaffOfOrder } from "@/lib/staff-order-notifications";
import { resolvePayoutRoute } from "@/lib/payout-routing";
import { isPayPalMethod } from "@/lib/payment-methods";
import { recordOrderEarnings } from "@/lib/payout-management";
import { accrueAffiliateOrder } from "@/lib/affiliate-accrual";
import { noPayoutVendorIds } from "@/lib/cj/payout-guard";
import { onOrderPaidForCj } from "@/lib/cj/runtime";
import { onOrderReadyForDropbazar } from "@/lib/dropbazar/runtime";
import { MARKET_CURRENCY } from "@/lib/market";
import { VENDOR_PAYABLE_ITEM } from "@/lib/supplier-payout";

export class PaymentVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentVerificationError";
  }
}

export type ExternalPayment = {
  orderId: string;
  provider: Exclude<PaymentProvider, "STRIPE">;
  /** PayPal capture id (PayPal and Venmo). */
  transactionId: string;
  /** PayPal order id the capture belongs to. Must match Order.paypalOrderId. */
  paypalOrderId: string;
  amountCents: number;
  currency: string;
};

/**
 * Mark an order PAID after the provider confirmed the capture. Idempotent.
 * Throws PaymentVerificationError when the payment does not match the order.
 */
export async function completeExternalPaidOrder(payment: ExternalPayment) {
  const transition = await prisma.$transaction(async (transaction) => {
    const order = await transaction.order.findUnique({
      where: { id: payment.orderId },
      select: {
        id: true, userId: true, orderNumber: true, total: true, currency: true, status: true, paymentStatus: true,
        paymentMethod: true, paypalOrderId: true, paymentTransactionId: true, marketingCartRevisionId: true, affiliateAccountingEnabled: true
      }
    });
    if (!order) throw new PaymentVerificationError("Captured payment references an unknown order.");
    if (order.paypalOrderId !== payment.paypalOrderId) {
      throw new PaymentVerificationError(`PayPal order ${payment.paypalOrderId} does not belong to order ${order.orderNumber}.`);
    }
    if (!isPayPalMethod(order.paymentMethod)) {
      throw new PaymentVerificationError(`Order ${order.orderNumber} was not placed for PayPal or Venmo.`);
    }
    if (payment.currency.toUpperCase() !== order.currency.toUpperCase()) {
      throw new PaymentVerificationError(`Captured currency ${payment.currency} does not match order ${order.orderNumber}.`);
    }
    if (payment.amountCents !== Math.round(Number(order.total) * 100)) {
      throw new PaymentVerificationError(`Captured amount does not match the total of order ${order.orderNumber}.`);
    }
    if (order.paymentStatus === "PAID") {
      if (order.paymentTransactionId && order.paymentTransactionId !== payment.transactionId) {
        throw new PaymentVerificationError(`Order ${order.orderNumber} is already paid by another transaction.`);
      }
      return { orderId: order.id, orderNumber: order.orderNumber, newlyPaid: false };
    }
    if (order.status === "CANCELLED") {
      throw new PaymentVerificationError(`Order ${order.orderNumber} was cancelled before the payment was captured; refund the capture in PayPal.`);
    }
    await lockMarketingCart(transaction, order.userId);
    const updated = await transaction.order.updateMany({
      where: { id: order.id, paymentStatus: { not: "PAID" }, status: { not: "CANCELLED" } },
      data: {
        paymentStatus: "PAID",
        status: "PAID",
        paymentProvider: payment.provider,
        paymentTransactionId: payment.transactionId,
        paidAt: new Date(),
        paymentMethodDetail: order.paymentMethod === "PAYLATER" ? "paylater" : payment.provider.toLowerCase()
      }
    });
    if (updated.count !== 1) return { orderId: order.id, orderNumber: order.orderNumber, newlyPaid: false };
    // Same order as the Stripe webhook: affiliate accrual runs before any ledger/payout rows exist.
    if (order.affiliateAccountingEnabled) await accrueAffiliateOrder(transaction, order.id);
    if (order.marketingCartRevisionId) {
      await recoverMarketingCartRevision(transaction, order.userId, order.marketingCartRevisionId);
    }
    await transaction.customerOrderEmailDelivery.createMany({ data: [{ orderId: order.id }], skipDuplicates: true });
    const providerName = payment.provider === "VENMO" ? "Venmo" : "PayPal";
    await transaction.notification.create({
      data: { userId: order.userId, orderId: order.id, href: `/orders/${order.id}`, title: "Payment received", message: `Your ${providerName} payment for order ${order.orderNumber} was received.`, type: "PAYMENT_RECEIVED" }
    });
    const orderItems = await transaction.orderItem.findMany({
      where: { orderId: order.id, vendorId: { not: null } },
      select: { productName: true, quantity: true, vendor: { select: { id: true, userId: true } } }
    });
    const vendorLines = new Map<string, { userId: string; items: Array<{ productName: string; quantity: number }> }>();
    for (const item of orderItems) {
      if (!item.vendor) continue;
      const lines = vendorLines.get(item.vendor.id) ?? { userId: item.vendor.userId, items: [] };
      lines.items.push({ productName: item.productName, quantity: item.quantity });
      vendorLines.set(item.vendor.id, lines);
    }
    for (const vendorOrder of vendorLines.values()) {
      await transaction.notification.create({
        data: {
          userId: vendorOrder.userId,
          orderId: order.id,
          href: `/vendor/orders/${order.id}`,
          title: "New order received",
          message: `Order ${order.orderNumber} (paid by ${providerName}): ${vendorOrder.items.map((item) => `${item.productName} × ${item.quantity}`).join(", ")}.`,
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
    return { orderId: order.id, orderNumber: order.orderNumber, newlyPaid: true };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 20_000 });

  // Side-effects below are idempotent and also safe to repeat on a webhook retry.
  try {
    await processCustomerOrderEmailDeliveries(transition.orderId);
  } catch (error) {
    console.error("Customer order confirmation is queued for retry.", { orderId: transition.orderId, error });
  }
  try {
    await processVendorOrderEmailDeliveries(transition.orderId);
    await recordOrderConversion(transition.orderId);
  } catch (error) {
    console.error("Vendor order emails are queued for retry.", { orderId: transition.orderId, error });
  }
  try {
    await notifyStaffOfOrder(transition.orderId);
  } catch (error) {
    console.error("Staff order notification is queued for retry.", { orderId: transition.orderId, error });
  }
  await recordPaidOrderLedger(transition.orderId, payment.transactionId);
  await allocateVendorPayouts(transition.orderId, transition.orderNumber);
  await recordOrderEarnings(transition.orderId);
  // CJ fulfillment: queue the unpaid CJ order for admin approval. Never throws.
  await onOrderPaidForCj(transition.orderId);
  await onOrderReadyForDropbazar(transition.orderId);
  return transition;
}

/**
 * Create HELD vendor payouts (released after delivery + return window), one per vendor in the order.
 * Payout = vendor item earnings + shipping collected for that vendor. Routed by the vendor's payout
 * settings (Stripe Connect by default), not by how the customer paid — see payout-routing.ts.
 */
/**
 * options.vendorShipping=false (Cash on Delivery through GramerBazaar's courier account): the delivery fee the
 * customer paid stays with GramerBazaar, which paid the courier, so it is not added to the vendor payout.
 */
export async function allocateVendorPayouts(orderId: string, orderNumber: string, options: { vendorShipping?: boolean } = {}) {
  const items = await prisma.orderItem.findMany({
    // The GramerBazaar Official Store (CJ products) gets no vendor payout; supplier products (Dropshipping.com.bd, DropBazar BD) never do.
    where: { orderId, vendorId: { not: null, notIn: await noPayoutVendorIds() }, vendorEarnings: { gt: 0 }, ...VENDOR_PAYABLE_ITEM },
    include: { vendor: { select: { id: true, userId: true, paypalEmail: true, venmoUsername: true, stripeAccountId: true, payoutMethod: true } } }
  });
  const order = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { paymentProvider: true, paymentMethod: true, vendorShippingAllocations: { select: { vendorId: true, shippingCost: true } } }
  });
  // Shipping collected for a vendor's items belongs to that vendor (they buy the label); no commission on it.
  const shippingByVendor = new Map<string, number>();
  for (const allocation of options.vendorShipping === false ? [] : order.vendorShippingAllocations) {
    shippingByVendor.set(allocation.vendorId, (shippingByVendor.get(allocation.vendorId) ?? 0) + Number(allocation.shippingCost));
  }
  const earnings = new Map<string, { amount: number; shipping: number; userId: string; route: ReturnType<typeof resolvePayoutRoute> }>();
  for (const item of items) {
    if (!item.vendor) continue;
    const payout = earnings.get(item.vendor.id) ?? {
      amount: shippingByVendor.get(item.vendor.id) ?? 0,
      shipping: shippingByVendor.get(item.vendor.id) ?? 0,
      userId: item.vendor.userId,
      route: resolvePayoutRoute(item.vendor, order)
    };
    payout.amount += Number(item.vendorEarnings);
    earnings.set(item.vendor.id, payout);
  }
  for (const [vendorId, payout] of earnings) {
    await prisma.$transaction(async (transaction) => {
      const current = await transaction.vendorPayout.findUnique({
        where: { vendorId_orderId: { vendorId, orderId } },
        select: { id: true }
      });
      if (current) return;
      const amount = new Prisma.Decimal(payout.amount.toFixed(2));
      const wallet = await transaction.vendorWallet.findUnique({ where: { vendorId }, select: { recoveryBalance: true } });
      const recovered = Prisma.Decimal.min(wallet?.recoveryBalance ?? new Prisma.Decimal(0), amount);
      const payable = amount.sub(recovered);
      await transaction.vendorPayout.create({
        data: {
          vendorId,
          orderId,
          amount: payable,
          currency: MARKET_CURRENCY,
          status: payable.isZero() ? "NO_PAYOUT_DUE" : "HELD",
          idempotencyKey: `payout-${orderId}-${vendorId}`,
          payoutMethod: payout.route.payoutMethod,
          payoutProvider: payout.route.payoutProvider,
          payoutDestination: payout.route.payoutDestination,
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
        if (walletUpdated.count !== 1) throw new Error("Vendor recovery balance changed during the sale allocation; retry.");
      } else {
        await transaction.vendorWallet.create({ data: { vendorId, pendingBalance: payable } });
      }
      if (recovered.greaterThan(0)) {
        await transaction.financialLedgerEntry.create({
          data: {
            orderId,
            vendorId,
            accountType: "VENDOR",
            type: "ADJUSTMENT",
            amount: recovered.negated(),
            currency: MARKET_CURRENCY,
            description: `Recovery balance offset from earnings for order ${orderNumber}`,
            idempotencyKey: `recovery-offset-sale-${orderId}-${vendorId}`
          }
        });
      }
      await transaction.notification.create({
        data: {
          userId: payout.userId,
          title: recovered.greaterThan(0) && payable.isZero() ? "Earnings applied to recovery balance" : "Order received",
          message: recovered.greaterThan(0)
            ? `${orderNumber}: ${recovered.toFixed(2)} was applied to your outstanding recovery balance. ${payable.toFixed(2)} remains held for normal payout processing.`
            : `A customer paid for order ${orderNumber}. Your earnings are held until delivery acceptance and the return window ends.`
        }
      });
    });
  }
}

/**
 * Cancel a still-unpaid order and return its stock. No-op unless the order is PENDING/PENDING.
 * paymentFailed=true records the provider decline as paymentStatus FAILED.
 */
export async function cancelUnpaidOrder(orderId: string, options: { paymentFailed?: boolean; customerMessage?: string } = {}) {
  return prisma.$transaction(async (transaction) => {
    const order = await transaction.order.findUnique({ where: { id: orderId }, select: { id: true, userId: true, orderNumber: true } });
    if (!order) return false;
    const cancelled = await transaction.order.updateMany({
      where: { id: orderId, status: "PENDING", paymentStatus: "PENDING" },
      data: { status: "CANCELLED", ...(options.paymentFailed ? { paymentStatus: "FAILED" as const } : {}) }
    });
    if (cancelled.count !== 1) return false;
    const items = await transaction.orderItem.findMany({ where: { orderId }, select: { productId: true, productVariantId: true, quantity: true } });
    for (const item of items) {
      if (item.productVariantId) {
        await transaction.productVariant.update({ where: { id: item.productVariantId }, data: { stock: { increment: item.quantity } } });
      }
      await transaction.product.update({ where: { id: item.productId }, data: { stock: { increment: item.quantity } } });
    }
    if (options.customerMessage) {
      await transaction.notification.create({
        data: { userId: order.userId, orderId: order.id, title: options.paymentFailed ? "Payment failed" : "Checkout not completed", message: options.customerMessage }
      });
    }
    return true;
  });
}
