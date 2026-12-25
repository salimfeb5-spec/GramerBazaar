import { notifyCustomer } from "@/lib/notification-recipients";
import { logPayout } from "@/lib/payout-management";
import { Prisma, type NotificationType, type ReturnCaseStatus, type ReturnReason } from "@prisma/client";
import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { getReturnRefundPolicy } from "@/lib/return-policy";
import { allocateRefund } from "@/lib/refund-allocation";
import { allocateAffiliateRefund } from "@/lib/affiliate-financial-allocation";
import { reverseAffiliateEarning } from "@/lib/affiliate-refund";
import { createPayPalRefund, refundablePayment, refundProviderName } from "@/lib/payment-refunds";
import { LOST_PAYPAL_DISPUTE_OUTCOMES } from "@/lib/payment-dispute-filters";
import { ADMIN_ROLES } from "@/lib/admin-roles";

const customerPaysReasons = new Set<ReturnReason>([
  "CHANGED_MIND",
  "NO_LONGER_NEEDED",
  "SIZE_PROBLEM",
  "WRONG_COLOR"
]);
const customerFaultReasons = new Set<ReturnReason>([
  "CHANGED_MIND",
  "NO_LONGER_NEEDED",
  "SIZE_PROBLEM",
  "WRONG_COLOR"
]);

export function returnShippingResponsibility(reason: ReturnReason) {
  return customerPaysReasons.has(reason) ? "CUSTOMER" : "VENDOR";
}

export function isCustomerFaultReason(reason: ReturnReason) {
  return customerFaultReasons.has(reason);
}

export async function auditReturnCase(caseId: string, actorId: string | null, action: string, details?: Prisma.InputJsonValue) {
  await prisma.returnCaseAudit.create({
    data: { caseId, actorId, action, ...(details ? { details } : {}) }
  });
}

export async function notifyReturnParties(caseId: string, title: string, body: string, type: NotificationType = "ADMIN_MESSAGE") {
  const returnCase = await prisma.returnCase.findUnique({
    where: { id: caseId },
    select: { customerId: true, orderId: true, vendor: { select: { userId: true } } }
  });
  // Return / refund updates also go to the customer's email(s) and browser notifications.
  if (returnCase?.customerId) {
    notifyCustomer(returnCase.customerId, { orderId: returnCase.orderId, subject: title, message: body, url: "/account/returns", emailType: type === "REFUND_SENT" ? "CUSTOMER_REFUND" : "CUSTOMER_RETURN_UPDATE" });
  }
  if (!returnCase) return;
  const ids = new Set([returnCase.customerId, returnCase.vendor?.userId].filter((id): id is string => Boolean(id)));
  if (!ids.size) return;
  await prisma.notification.createMany({
    data: [...ids].map((userId) => ({ userId, title, message: body, type }))
  });
}

export async function notifyAdmins(title: string, body: string) {
  const admins = await prisma.user.findMany({ where: { role: { in: [...ADMIN_ROLES] }, isActive: true }, select: { id: true } });
  if (admins.length) {
    await prisma.notification.createMany({ data: admins.map(({ id }) => ({ userId: id, title, message: body })) });
  }
}

export async function settleSuccessfulReturnRefund(refundId: string, stripe: Stripe) {
  const refundRecord = await prisma.stripeRefundRecord.findUnique({
    where: { id: refundId },
    include: {
      case: {
        include: {
          order: { select: { id: true, orderNumber: true, total: true, currency: true, userId: true } },
          orderItem: { select: { quantity: true, unitPrice: true } },
          vendor: { select: { id: true, userId: true } }
        }
      }
    }
  });
  if (!refundRecord?.stripeRefundId) throw new Error("Refund record has no Stripe refund identifier.");

  let reversalId: string | undefined;
  let reversalFailure: string | undefined;
  let reversalStatus = "NOT_REQUIRED";
  if (Number(refundRecord.vendorReversalAmount) > 0 && refundRecord.case.vendorId) {
    const payout = await prisma.vendorPayout.findUnique({
      where: { vendorId_orderId: { vendorId: refundRecord.case.vendorId, orderId: refundRecord.case.orderId } },
      select: { stripeTransferId: true, amount: true, status: true }
    });
    let transferId = payout?.stripeTransferId ?? null;
    if (!transferId) {
      const transfers = await stripe.transfers.list({
        transfer_group: `gramerbazaar_${refundRecord.case.orderId}`,
        limit: 100
      });
      transferId = transfers.data.find((transfer) => {
        const destination = typeof transfer.destination === "string" ? transfer.destination : transfer.destination?.id;
        return destination && transfer.metadata.vendorId === refundRecord.case.vendorId;
      })?.id ?? null;
    }
    if (transferId) {
      const claimed = await prisma.stripeRefundRecord.updateMany({
        where: {
          id: refundRecord.id,
          status: "succeeded",
          transferReversalStatus: { in: ["NOT_REQUIRED", "FAILED"] },
          stripeTransferReversalId: null
        },
        data: { transferReversalStatus: "PROCESSING", transferReversalAttempts: { increment: 1 } }
      });
      if (claimed.count === 1) {
        const attempt = await prisma.stripeRefundRecord.findUniqueOrThrow({
          where: { id: refundRecord.id },
          select: { transferReversalAttempts: true }
        });
        try {
          const reversal = await stripe.transfers.createReversal(
            transferId,
            { amount: Math.round(Number(refundRecord.vendorReversalAmount) * 100), metadata: { caseId: refundRecord.caseId, refundId: refundRecord.stripeRefundId } },
            { idempotencyKey: `return-reversal-${refundRecord.id}-${attempt.transferReversalAttempts}` }
          );
          reversalId = reversal.id;
          reversalStatus = "REVERSED";
        } catch (error) {
          reversalStatus = "FAILED";
          reversalFailure = error instanceof Error ? error.message.slice(0, 1000) : "Stripe transfer reversal failed.";
        }
      } else {
        const current = await prisma.stripeRefundRecord.findUniqueOrThrow({
          where: { id: refundRecord.id },
          select: { stripeTransferReversalId: true, transferReversalStatus: true }
        });
        reversalId = current.stripeTransferReversalId ?? undefined;
        reversalStatus = current.transferReversalStatus;
      }
    }
  }

  const refundAmount = new Prisma.Decimal(refundRecord.amount);
  const vendorAmount = new Prisma.Decimal(refundRecord.vendorReversalAmount);
  const commissionAmount = new Prisma.Decimal(refundRecord.commissionReversed);
  let reversalLedgerAdded = false;
  const amountsApplied = await prisma.$transaction(async (transaction) => {
    await transaction.stripeRefundRecord.updateMany({
      where: { id: refundRecord.id, transferReversalStatus: { not: "REVERSED" } },
      data: {
        status: "succeeded",
        ...(reversalId ? { stripeTransferReversalId: reversalId } : {}),
        transferReversalStatus: reversalStatus,
        failureReason: reversalFailure ?? null
      }
    });
    await logPayout(transaction, {
      idempotencyKey: `refunded-return-${refundRecord.id}`,
      action: "REFUNDED",
      orderId: refundRecord.case.orderId, vendorId: refundRecord.case.vendorId ?? null,
      amount: refundAmount, transactionId: refundRecord.stripeRefundId ?? null,
      message: `Return refund ${refundAmount.toFixed(2)} to customer; vendor share −${vendorAmount.toFixed(2)}, commission −${commissionAmount.toFixed(2)}.`
    });
    const payoutReversalAlreadyApplied = await transaction.financialLedgerEntry.findUnique({
      where: { idempotencyKey: `return-payout-reversal-marketplace-${refundRecord.id}` },
      select: { id: true }
    });
    if (reversalStatus === "REVERSED" && !payoutReversalAlreadyApplied) {
      if (refundRecord.case.vendorId) {
        const payout = await transaction.vendorPayout.findUnique({
          where: { vendorId_orderId: { vendorId: refundRecord.case.vendorId, orderId: refundRecord.case.orderId } }
        });
        if (payout) {
          const remaining = Math.max(0, Number(payout.amount) - Number(vendorAmount));
          await transaction.vendorPayout.update({
            where: { id: payout.id },
            data: {
              amount: new Prisma.Decimal(remaining.toFixed(2)),
              status: remaining === 0 ? "REVERSED" : "PARTIALLY_REVERSED"
            }
          });
        }
      }
      const reversalLedger = await transaction.financialLedgerEntry.createMany({
        data: [
          {
            orderId: refundRecord.case.orderId,
            orderItemId: refundRecord.case.orderItemId,
            caseId: refundRecord.caseId,
            vendorId: refundRecord.case.vendorId,
            accountType: "VENDOR",
            type: "PAYOUT",
            amount: vendorAmount,
            currency: refundRecord.case.order.currency,
            description: `Vendor payout reversal recovered for ${refundRecord.case.order.orderNumber}`,
            idempotencyKey: `return-payout-reversal-vendor-${refundRecord.id}`,
            stripeObjectId: reversalId
          },
          {
            orderId: refundRecord.case.orderId,
            orderItemId: refundRecord.case.orderItemId,
            caseId: refundRecord.caseId,
            vendorId: refundRecord.case.vendorId,
            accountType: "MARKETPLACE",
            type: "PAYOUT",
            amount: vendorAmount,
            currency: refundRecord.case.order.currency,
            description: `Vendor payout reversal recovered for ${refundRecord.case.order.orderNumber}`,
            idempotencyKey: `return-payout-reversal-marketplace-${refundRecord.id}`,
            stripeObjectId: reversalId
          }
        ],
        skipDuplicates: true
      });
      reversalLedgerAdded = reversalLedger.count > 0;
    }
    const refundMarker = await transaction.financialLedgerEntry.createMany({
      data: [{
        orderId: refundRecord.case.orderId,
        orderItemId: refundRecord.case.orderItemId,
        caseId: refundRecord.caseId,
        userId: refundRecord.case.customerId,
        accountType: "CUSTOMER",
        type: "REFUND",
        amount: refundAmount,
        currency: refundRecord.case.order.currency,
        description: `Refund for ${refundRecord.case.order.orderNumber}`,
        idempotencyKey: `return-refund-customer-${refundRecord.id}`,
        stripeObjectId: refundRecord.stripeRefundId
      }],
      skipDuplicates: true
    });
    const firstSettlement = refundMarker.count === 1;
    if (!firstSettlement && !reversalLedgerAdded) return false;
    if (firstSettlement) {
      await reverseAffiliateEarning(transaction, refundRecord.case.orderItemId, refundRecord.id, refundRecord.affiliateReversalAmount);
    }

    if (refundRecord.case.vendorId && vendorAmount.greaterThan(0)) {
      const payout = await transaction.vendorPayout.findUnique({
        where: { vendorId_orderId: { vendorId: refundRecord.case.vendorId, orderId: refundRecord.case.orderId } },
        select: { id: true, amount: true, status: true }
      });
      if (payout) {
        const remainingPayout = Prisma.Decimal.max(new Prisma.Decimal(0), payout.amount.sub(vendorAmount));
        if (firstSettlement && ["HELD", "READY", "FAILED"].includes(payout.status)) {
          const balanceField = payout.status === "HELD" ? "pendingBalance" : "availableBalance";
          const wallet = await transaction.vendorWallet.findUnique({
            where: { vendorId: refundRecord.case.vendorId },
            select: { pendingBalance: true, availableBalance: true }
          });
          const currentBalance = wallet?.[balanceField] ?? new Prisma.Decimal(0);
          const toDeduct = Prisma.Decimal.min(currentBalance, vendorAmount);
          if (toDeduct.greaterThan(0)) {
            await transaction.vendorWallet.update({
              where: { vendorId: refundRecord.case.vendorId },
              data: { [balanceField]: { decrement: toDeduct } }
            });
          }
          const shortfall = vendorAmount.sub(toDeduct);
          if (shortfall.greaterThan(0)) {
            await transaction.vendorWallet.upsert({
              where: { vendorId: refundRecord.case.vendorId },
              update: { recoveryBalance: { increment: shortfall } },
              create: { vendorId: refundRecord.case.vendorId, recoveryBalance: shortfall }
            });
          }
          await transaction.vendorPayout.update({
            where: { id: payout.id },
            data: {
              amount: remainingPayout,
              ...(remainingPayout.isZero() ? { status: "NO_PAYOUT_DUE" } : {})
            }
          });
        } else if (firstSettlement && ["TRANSFERRED", "PARTIALLY_REVERSED", "REVERSED"].includes(payout.status)) {
          if (reversalStatus === "REVERSED") {
            const wallet = await transaction.vendorWallet.findUnique({
              where: { vendorId: refundRecord.case.vendorId },
              select: { paidBalance: true }
            });
            const paidReduction = Prisma.Decimal.min(wallet?.paidBalance ?? new Prisma.Decimal(0), vendorAmount);
            if (paidReduction.greaterThan(0)) {
              await transaction.vendorWallet.update({
                where: { vendorId: refundRecord.case.vendorId },
                data: { paidBalance: { decrement: paidReduction } }
              });
            }
          } else {
            await transaction.vendorWallet.upsert({
              where: { vendorId: refundRecord.case.vendorId },
              update: { recoveryBalance: { increment: vendorAmount } },
              create: { vendorId: refundRecord.case.vendorId, recoveryBalance: vendorAmount }
            });
          }
        } else if (reversalLedgerAdded && reversalStatus === "REVERSED") {
          const wallet = await transaction.vendorWallet.findUnique({
            where: { vendorId: refundRecord.case.vendorId },
            select: { paidBalance: true, recoveryBalance: true }
          });
          const paidReduction = Prisma.Decimal.min(wallet?.paidBalance ?? new Prisma.Decimal(0), vendorAmount);
          const recoveryReduction = Prisma.Decimal.min(wallet?.recoveryBalance ?? new Prisma.Decimal(0), vendorAmount);
          await transaction.vendorWallet.upsert({
            where: { vendorId: refundRecord.case.vendorId },
            update: {
              paidBalance: { decrement: paidReduction },
              recoveryBalance: { decrement: recoveryReduction }
            },
            create: { vendorId: refundRecord.case.vendorId }
          });
        }
      }
    }

    if (!firstSettlement) return false;
    if (refundRecord.case.vendorId && (vendorAmount.greaterThan(0) || commissionAmount.greaterThan(0))) {
      await transaction.vendorWallet.upsert({
        where: { vendorId: refundRecord.case.vendorId },
        update: {
          refundDeductions: { increment: vendorAmount },
          commissionDeductions: { increment: commissionAmount }
        },
        create: {
          vendorId: refundRecord.case.vendorId,
          refundDeductions: vendorAmount,
          commissionDeductions: commissionAmount
        }
      });
    }

    await transaction.financialLedgerEntry.createMany({
      data: [
        {
          orderId: refundRecord.case.orderId,
          orderItemId: refundRecord.case.orderItemId,
          caseId: refundRecord.caseId,
          userId: refundRecord.case.customerId,
          accountType: "CUSTOMER",
          type: "REFUND",
          amount: refundAmount,
          currency: refundRecord.case.order.currency,
          description: `Refund for ${refundRecord.case.order.orderNumber}`,
          idempotencyKey: `return-refund-customer-${refundRecord.id}`,
          stripeObjectId: refundRecord.stripeRefundId
        },
        {
          orderId: refundRecord.case.orderId,
          orderItemId: refundRecord.case.orderItemId,
          caseId: refundRecord.caseId,
          accountType: "MARKETPLACE",
          type: Number(refundRecord.amount) >= Number(refundRecord.case.orderItem.unitPrice) * refundRecord.case.quantity ? "REFUND" : "PARTIAL_REFUND",
          amount: refundAmount.negated(),
          currency: refundRecord.case.order.currency,
          description: `Customer refund for ${refundRecord.case.order.orderNumber}`,
          idempotencyKey: `return-refund-marketplace-${refundRecord.id}`,
          stripeObjectId: refundRecord.stripeRefundId
        },
        {
          orderId: refundRecord.case.orderId,
          orderItemId: refundRecord.case.orderItemId,
          caseId: refundRecord.caseId,
          vendorId: refundRecord.case.vendorId,
          accountType: "MARKETPLACE",
          type: "COMMISSION_REVERSAL",
          amount: commissionAmount.negated(),
          currency: refundRecord.case.order.currency,
          description: `Commission reversal for ${refundRecord.case.order.orderNumber}`,
          idempotencyKey: `return-commission-reversal-${refundRecord.id}`,
          stripeObjectId: refundRecord.stripeRefundId
        },
        ...(refundRecord.case.vendorId ? [{
          orderId: refundRecord.case.orderId,
          orderItemId: refundRecord.case.orderItemId,
          caseId: refundRecord.caseId,
          vendorId: refundRecord.case.vendorId,
          accountType: "VENDOR" as const,
          type: "REFUND" as const,
          amount: vendorAmount.negated(),
          currency: refundRecord.case.order.currency,
          description: `Vendor refund share for ${refundRecord.case.order.orderNumber}`,
          idempotencyKey: `return-refund-vendor-${refundRecord.id}`,
          stripeObjectId: refundRecord.stripeRefundId
        }] : [])
      ],
      skipDuplicates: true
    });

    await transaction.returnCase.update({
      where: { id: refundRecord.caseId },
      data: {
        refundAmount: { increment: refundAmount },
        vendorRefundAmount: { increment: vendorAmount },
        commissionReversed: { increment: commissionAmount },
        status: "REFUNDED",
        closedAt: new Date()
      }
    });
    const orderRefunds = await transaction.stripeRefundRecord.aggregate({
      where: { case: { orderId: refundRecord.case.orderId }, status: "succeeded" },
      _sum: { amount: true }
    });
    if (Number(orderRefunds._sum.amount ?? 0) >= Number(refundRecord.case.order.total)) {
      await transaction.order.update({
        where: { id: refundRecord.case.orderId },
        data: { paymentStatus: "REFUNDED", status: "REFUNDED" }
      });
    }
    await transaction.returnCaseAudit.create({
      data: {
        caseId: refundRecord.caseId,
        action: "REFUND_SUCCEEDED",
        details: { refundId: refundRecord.stripeRefundId, amount: refundRecord.amount.toString(), transferReversalStatus: reversalStatus }
      }
    });
    return true;
  });

  if (amountsApplied) {
    await notifyReturnParties(refundRecord.caseId, "Refund sent", `A refund of ${refundRecord.case.order.currency} ${Number(refundRecord.amount).toFixed(2)} was sent for order ${refundRecord.case.order.orderNumber}.`);
    if (reversalStatus === "REVERSED") {
      await notifyAdmins("Vendor transfer reversed", `Stripe reversed the vendor portion of a return refund for order ${refundRecord.case.order.orderNumber}.`);
    }
  }
  if (reversalStatus === "FAILED") {
    await notifyAdmins("Vendor transfer reversal failed", `A customer refund succeeded, but the vendor transfer reversal failed for order ${refundRecord.case.order.orderNumber}; retry the reconciliation from the admin Returns center.`);
  }
  return { reversalStatus };
}

export async function requestStripeRefund(caseId: string, amount: number, actorId: string, stripe: Stripe) {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter a refund amount greater than zero.");
  const policy = await getReturnRefundPolicy();
  const cents = (value: Prisma.Decimal | number) => Math.round(Number(value) * 100);
  const roundedCents = cents(amount);
  if (roundedCents <= 0) throw new Error("Enter a refund amount of at least one cent.");
  const reservation = await prisma.$transaction(async (transaction) => {
    const reference = await transaction.returnCase.findUnique({ where: { id: caseId }, select: { orderItemId: true } });
    if (!reference) throw new Error("Return case not found.");
    await transaction.$queryRaw`SELECT "id" FROM "OrderItem" WHERE "id" = ${reference.orderItemId} FOR UPDATE`;
    const returnCase = await transaction.returnCase.findUniqueOrThrow({
      where: { id: caseId },
      include: {
        order: { select: { id: true, orderNumber: true, paymentStatus: true, paymentProvider: true, paymentTransactionId: true, stripePaymentIntentId: true, currency: true } },
        orderItem: { select: { quantity: true, unitPrice: true, marketplaceFee: true, vendorEarnings: true, affiliateEarning: { select: { id: true, amount: true } } } }
      }
    });
    if (returnCase.requestType !== "RETURN" || !["RETURN_RECEIVED", "REFUND_PENDING"].includes(returnCase.status)) {
      throw new Error("A refund can be issued only after the returned item is received.");
    }
    const payment = refundablePayment(returnCase.order);
    if (!payment) {
      throw new Error("This order was not paid online (Stripe, PayPal or Venmo). An administrator must record and reconcile the external refund.");
    }
    // A PayPal/Venmo dispute that is open or was lost already returns (or may return) the money.
    const paypalDispute = await transaction.payPalDispute.findFirst({
      where: { orderId: returnCase.order.id, OR: [{ status: { not: "RESOLVED" } }, { outcome: { in: [...LOST_PAYPAL_DISPUTE_OUTCOMES] } }] },
      select: { paypalDisputeId: true }
    });
    if (paypalDispute) throw new Error(`PayPal dispute ${paypalDispute.paypalDisputeId} exists for this order; resolve it in PayPal before issuing a refund.`);
    if (returnCase.orderItem.affiliateEarning) {
      const chargeDispute = await transaction.stripeChargeDispute.findFirst({
        where: { orderId: returnCase.order.id, status: { notIn: ["won", "warning_closed"] } },
        select: { id: true }
      });
      const chargeReversal = await transaction.affiliateEarningEntry.findFirst({
        where: { earningId: returnCase.orderItem.affiliateEarning.id, idempotencyKey: { startsWith: "affiliate-refund-charge-dispute-" } },
        select: { id: true }
      });
      if (chargeDispute || chargeReversal) throw new Error("A Stripe charge dispute exists for this order; administrator reconciliation is required before issuing a refund.");
      const deliveryRefund = await transaction.deliveryDisputeRefund.findFirst({
        where: { dispute: { orderId: returnCase.order.id }, status: { in: ["requested", "pending", "processing", "requires_action", "succeeded"] } },
        select: { id: true }
      });
      if (deliveryRefund) throw new Error("A delivery-dispute refund already exists for this order; administrator reconciliation is required.");
    }
    const prior = await transaction.stripeRefundRecord.findMany({
      where: { case: { orderItemId: reference.orderItemId } },
      orderBy: { createdAt: "desc" }
    });
    const current = prior.find((item) => item.caseId === caseId && ["requested", "pending", "processing", "requires_action"].includes(item.status));
    if (current) {
      if (cents(current.amount) !== roundedCents) throw new Error("A refund with a different amount is already being processed for this case.");
      return { record: current, returnCase };
    }
    if (prior.some((item) => ["requested", "pending", "processing", "requires_action"].includes(item.status))) {
      throw new Error("Another refund for this order item is still being processed.");
    }
    const reserved = prior.filter((item) => ["requested", "pending", "processing", "requires_action", "succeeded"].includes(item.status));
    const productCents = cents(returnCase.orderItem.unitPrice) * returnCase.quantity;
    const maxRefundCents = isCustomerFaultReason(returnCase.reason)
      ? Math.round(productCents * policy.customerFaultRefundPercent / 100)
      : productCents;
    const caseReserved = reserved.filter((item) => item.caseId === caseId).reduce((sum, item) => sum + cents(item.amount), 0);
    const remaining = maxRefundCents - caseReserved;
    if (roundedCents > remaining) throw new Error(`The remaining refundable product amount is ${returnCase.order.currency} ${(remaining / 100).toFixed(2)}.`);
    const previous = reserved.reduce((sum, item) => ({
      amount: sum.amount + cents(item.amount),
      vendor: sum.vendor + cents(item.vendorReversalAmount),
      commission: sum.commission + cents(item.commissionReversed)
    }), { amount: 0, vendor: 0, commission: 0 });
    const affiliateTotal = returnCase.orderItem.affiliateEarning?.amount;
    const affiliatePrevious = reserved.reduce((sum, item) => sum + cents(item.affiliateReversalAmount), 0);
    const affiliateAllocation = returnCase.vendorId && affiliateTotal ? allocateAffiliateRefund({
      vendor: cents(returnCase.orderItem.vendorEarnings),
      marketplace: cents(returnCase.orderItem.marketplaceFee),
      affiliate: cents(affiliateTotal)
    }, roundedCents, {
      amount: previous.amount, vendor: previous.vendor, marketplace: previous.commission, affiliate: affiliatePrevious
    }) : null;
    const allocation = affiliateAllocation ? { vendor: affiliateAllocation.vendor, commission: affiliateAllocation.marketplace }
      : returnCase.vendorId ? allocateRefund(
      cents(returnCase.orderItem.unitPrice) * returnCase.orderItem.quantity,
      cents(returnCase.orderItem.vendorEarnings),
      cents(returnCase.orderItem.marketplaceFee),
      roundedCents,
      previous
    ) : { vendor: 0, commission: 0 };
    const record = await transaction.stripeRefundRecord.create({
      data: {
        caseId,
        stripePaymentIntentId: payment.reference,
        refundProvider: payment.provider,
        amount: new Prisma.Decimal(roundedCents).div(100),
        vendorReversalAmount: new Prisma.Decimal(allocation.vendor).div(100),
        commissionReversed: new Prisma.Decimal(allocation.commission).div(100),
        affiliateReversalAmount: new Prisma.Decimal(affiliateAllocation?.affiliate ?? 0).div(100),
        status: "requested",
        idempotencyKey: `return-refund-${caseId}-${prior.filter((item) => item.caseId === caseId).length + 1}`
      }
    });
    await transaction.returnCase.update({
      where: { id: caseId },
      data: { status: "REFUND_PENDING", refundRequestedAt: new Date() }
    });
    return { record, returnCase };
  });
  let { record } = reservation;
  const { returnCase } = reservation;
  const roundedAmount = roundedCents / 100;
  if (record.stripeRefundId) {
    return { refundId: record.stripeRefundId, status: record.status, reversalStatus: record.transferReversalStatus };
  }
  await auditReturnCase(caseId, actorId, "REFUND_REQUESTED", { amount: roundedAmount, provider: record.refundProvider, paymentReference: record.stripePaymentIntentId });
  if (record.refundProvider !== "STRIPE") {
    // PayPal / Venmo: refund the PayPal capture. Allocation and settlement are identical to Stripe.
    let providerRefund: Awaited<ReturnType<typeof createPayPalRefund>>;
    try {
      providerRefund = await createPayPalRefund({
        captureId: record.stripePaymentIntentId,
        amountCents: roundedCents,
        currency: returnCase.order.currency,
        idempotencyKey: record.idempotencyKey,
        customId: record.id
      });
    } catch (error) {
      await prisma.stripeRefundRecord.update({
        where: { id: record.id },
        data: { status: "failed", failureReason: error instanceof Error ? error.message.slice(0, 1000) : "PayPal refund failed." }
      });
      await auditReturnCase(caseId, actorId, "REFUND_FAILED", { message: error instanceof Error ? error.message : "PayPal refund failed." });
      await notifyAdmins("Refund failed", `A ${refundProviderName(record.refundProvider)} refund failed for order ${returnCase.order.orderNumber}, case ${caseId}.`);
      throw error;
    }
    record = await prisma.stripeRefundRecord.update({
      where: { id: record.id },
      data: { stripeRefundId: providerRefund.id, status: providerRefund.status, failureReason: providerRefund.failureReason }
    });
    if (providerRefund.status === "succeeded") {
      const settled = await settleSuccessfulReturnRefund(record.id, stripe);
      return { refundId: providerRefund.id, status: providerRefund.status, reversalStatus: settled.reversalStatus };
    }
    if (providerRefund.status === "failed" || providerRefund.status === "canceled") {
      await failReturnRefund(record.id, providerRefund.failureReason ?? "PayPal declined the refund.");
      throw new Error(`${refundProviderName(record.refundProvider)} declined the refund.`);
    }
    return { refundId: providerRefund.id, status: providerRefund.status, reversalStatus: "PENDING" };
  }
  let refund: Stripe.Refund;
  try {
    refund = await stripe.refunds.create({
      payment_intent: record.stripePaymentIntentId,
      amount: Math.round(roundedAmount * 100),
      metadata: { caseId, orderId: returnCase.order.id, refundRecordId: record.id }
    }, { idempotencyKey: record.idempotencyKey });
  } catch (error) {
    await prisma.stripeRefundRecord.update({
      where: { id: record.id },
      data: { status: "failed", failureReason: error instanceof Error ? error.message.slice(0, 1000) : "Stripe refund failed." }
    });
    await auditReturnCase(caseId, actorId, "REFUND_FAILED", { message: error instanceof Error ? error.message : "Stripe refund failed." });
    await notifyAdmins("Refund failed", `A Stripe refund failed for order ${returnCase.order.orderNumber}, case ${caseId}.`);
    throw error;
  }
  record = await prisma.stripeRefundRecord.update({
    where: { id: record.id },
    data: { stripeRefundId: refund.id, status: refund.status ?? "pending" }
  });
  if (refund.status === "succeeded") {
    const settled = await settleSuccessfulReturnRefund(record.id, stripe);
    return { refundId: refund.id, status: refund.status, reversalStatus: settled.reversalStatus };
  }
  return { refundId: refund.id, status: refund.status ?? "pending", reversalStatus: "PENDING" };
}

/**
 * A refund the provider declined after it was requested. Same handling as the Stripe webhook:
 * the case goes back to RETURN_RECEIVED so an administrator can retry.
 */
export async function failReturnRefund(refundRecordId: string, reason: string) {
  const record = await prisma.stripeRefundRecord.update({
    where: { id: refundRecordId },
    data: { status: "failed", failureReason: reason.slice(0, 1000) },
    select: { id: true, caseId: true, stripeRefundId: true }
  });
  await prisma.returnCase.update({ where: { id: record.caseId }, data: { status: "RETURN_RECEIVED" } });
  await prisma.returnCaseAudit.create({
    data: { caseId: record.caseId, action: "REFUND_FAILED", details: { refundId: record.stripeRefundId, reason } }
  });
  await notifyReturnParties(record.caseId, "Refund could not be completed", "The payment provider did not complete this refund. The marketplace team has been notified.");
  await notifyAdmins("Refund failed", `Refund ${record.stripeRefundId ?? record.id} failed for return case ${record.caseId}.`);
}

export async function recordPaidOrderLedger(orderId: string, stripePaymentIntentId: string, options: { vendorShipping?: boolean } = {}) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true, vendorShippingAllocations: true }
  });
  if (!order) throw new Error("Cannot create payment ledger entries for an unknown order.");
  const entries: Prisma.FinancialLedgerEntryCreateManyInput[] = [{
      orderId,
      userId: order.userId,
      accountType: "CUSTOMER",
      type: "SALE",
      amount: new Prisma.Decimal(order.total).negated(),
      currency: order.currency,
      description: `Customer payment for order ${order.orderNumber}`,
      idempotencyKey: `sale-customer-order-${order.id}`,
      stripeObjectId: stripePaymentIntentId
    }, {
      orderId,
      accountType: "MARKETPLACE",
      type: "SALE",
      amount: new Prisma.Decimal(order.total),
      currency: order.currency,
      description: `Marketplace collection for order ${order.orderNumber}`,
      idempotencyKey: `sale-marketplace-order-${order.id}`,
      stripeObjectId: stripePaymentIntentId
    }];
  for (const item of order.items) {
    if (item.vendorId) {
      entries.push({
        orderId,
        orderItemId: item.id,
        vendorId: item.vendorId,
        accountType: "VENDOR",
        type: "SALE",
        amount: new Prisma.Decimal(item.vendorEarnings),
        currency: order.currency,
        description: `Vendor earnings ${item.productName}`,
        idempotencyKey: `sale-vendor-${item.id}`,
        stripeObjectId: stripePaymentIntentId
      });
      entries.push({
        orderId,
        orderItemId: item.id,
        vendorId: item.vendorId,
        accountType: "MARKETPLACE",
        type: "COMMISSION",
        amount: new Prisma.Decimal(item.marketplaceFee),
        currency: order.currency,
        description: `Marketplace commission ${item.productName}`,
        idempotencyKey: `commission-marketplace-${item.id}`,
        stripeObjectId: stripePaymentIntentId
      });
    }
  }
  // Shipping collected for a vendor is the vendor's (they buy the label); no commission on shipping.
  // Cash on Delivery through GramerBazaar's courier account (vendorShipping=false): it stays with GramerBazaar.
  for (const allocation of options.vendorShipping === false ? [] : order.vendorShippingAllocations) {
    if (new Prisma.Decimal(allocation.shippingCost).lessThanOrEqualTo(0)) continue;
    entries.push({
      orderId,
      vendorId: allocation.vendorId,
      accountType: "VENDOR",
      type: "SALE",
      amount: new Prisma.Decimal(allocation.shippingCost),
      currency: order.currency,
      description: `Vendor shipping collected for order ${order.orderNumber}`,
      idempotencyKey: `sale-vendor-shipping-${order.id}-${allocation.vendorId}`,
      stripeObjectId: stripePaymentIntentId
    });
  }
  await prisma.financialLedgerEntry.createMany({ data: entries, skipDuplicates: true });
}
