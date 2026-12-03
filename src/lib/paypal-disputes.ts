/**
 * PayPal / Venmo dispute lifecycle (CUSTOMER.DISPUTE.CREATED / UPDATED / RESOLVED) and
 * capture money-back events (PAYMENT.CAPTURE.REVERSED, and PAYMENT.CAPTURE.REFUNDED that did not
 * come from our own return / delivery-dispute workflows).
 *
 * Matches the Stripe dispute behaviour and extends it:
 *   open      → PayPalDispute row, audit, admins + vendors notified, payouts frozen
 *               (order-payout-workflow treats any non-RESOLVED dispute like an active Stripe dispute)
 *   won       → hold released; payouts continue on the next payout run
 *   lost      → PaymentReversal settled once (ledger, vendor, affiliate, commission, recovery)
 *   reversal / PayPal-side refund → PaymentReversal keyed to the dispute when one exists for the
 *               capture, so a chargeback and its dispute resolution can never both reverse money
 *
 * Every webhook re-reads the dispute from the PayPal API; event bodies are never trusted for state.
 */
import { Prisma, type PaymentProvider } from "@prisma/client";
import { MARKET_CURRENCY } from "@/lib/market";
import { prisma } from "@/lib/prisma";
import { getPayPalDisputeDetails, listPayPalDisputesForCapture, payPalValueToCents, type PayPalDisputeDetails } from "@/lib/paypal";
import { auditOnce, ensurePaymentReversal, notifyAdminsTx, settlePaymentReversal, type ReversalSource } from "@/lib/payment-reversal";
import { notifyAdmins } from "@/lib/return-workflow";
import { LOST_PAYPAL_DISPUTE_OUTCOMES } from "@/lib/payment-dispute-filters";

/** Outcomes where the merchant gave the money back to the buyer. */
const LOST_OUTCOMES = new Set<string>(LOST_PAYPAL_DISPUTE_OUTCOMES);
/** Outcomes where the merchant keeps the money. */
const WON_OUTCOMES = new Set(["RESOLVED_SELLER_FAVOUR", "CANCELED_BY_BUYER", "DENIED"]);

export type DisputeOutcomeClass = "LOST" | "WON" | "COVERED_BY_PAYPAL" | "UNKNOWN";

export function classifyDisputeOutcome(outcome: string | null | undefined): DisputeOutcomeClass {
  if (!outcome) return "UNKNOWN";
  if (LOST_OUTCOMES.has(outcome)) return "LOST";
  if (WON_OUTCOMES.has(outcome)) return "WON";
  // PayPal paid the buyer from its own funds (seller protection); the merchant is not debited.
  if (outcome === "RESOLVED_WITH_PAYOUT") return "COVERED_BY_PAYPAL";
  return "UNKNOWN";
}

function parseDate(value: string | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function findOrderForDispute(details: PayPalDisputeDetails) {
  for (const transaction of details.disputed_transactions ?? []) {
    if (transaction.seller_transaction_id) {
      const order = await prisma.order.findUnique({
        where: { paymentTransactionId: transaction.seller_transaction_id },
        select: { id: true, orderNumber: true, paymentProvider: true, currency: true }
      });
      if (order) return { order, captureId: transaction.seller_transaction_id };
    }
    // custom = the capture's custom_id, which checkout sets to our Order.id.
    if (transaction.custom) {
      const order = await prisma.order.findUnique({ where: { id: transaction.custom }, select: { id: true, orderNumber: true, paymentProvider: true, currency: true } });
      if (order) return { order, captureId: transaction.seller_transaction_id ?? null };
    }
  }
  return { order: null, captureId: details.disputed_transactions?.[0]?.seller_transaction_id ?? null };
}

function providerOf(paymentProvider: PaymentProvider | null | undefined): PaymentProvider {
  return paymentProvider === "VENMO" ? "VENMO" : "PAYPAL";
}

async function vendorUserIds(tx: Prisma.TransactionClient, orderId: string) {
  const items = await tx.orderItem.findMany({ where: { orderId, vendorId: { not: null } }, select: { vendor: { select: { userId: true } } } });
  return [...new Set(items.flatMap((item) => item.vendor ? [item.vendor.userId] : []))];
}

/**
 * Bring our PayPalDispute row in line with PayPal and run the lifecycle side-effects once.
 * Safe to call any number of times for the same dispute (webhook retries, duplicate events).
 */
export async function syncPayPalDispute(paypalDisputeId: string, eventId: string | null) {
  const details = await getPayPalDisputeDetails(paypalDisputeId);
  const { order, captureId } = await findOrderForDispute(details);
  const amountCents = details.dispute_amount ? payPalValueToCents(details.dispute_amount.value) ?? 0 : 0;
  const refundedCents = details.dispute_outcome?.amount_refunded ? payPalValueToCents(details.dispute_outcome.amount_refunded.value) ?? 0 : 0;
  const outcome = details.dispute_outcome?.outcome_code ?? null;
  const resolved = details.status === "RESOLVED";
  const provider = providerOf(order?.paymentProvider);
  const currency = details.dispute_amount?.currency_code ?? order?.currency ?? MARKET_CURRENCY;

  const dispute = await prisma.$transaction(async (tx) => {
    const prior = await tx.payPalDispute.findUnique({ where: { paypalDisputeId } });
    const data = {
      orderId: order?.id ?? prior?.orderId ?? null,
      provider,
      captureId: captureId ?? prior?.captureId ?? null,
      amount: new Prisma.Decimal(amountCents).div(100),
      currency,
      reason: details.reason ?? null,
      status: details.status,
      lifecycleStage: details.dispute_life_cycle_stage ?? null,
      channel: details.dispute_channel ?? null,
      outcome,
      refundedAmount: new Prisma.Decimal(refundedCents).div(100),
      sellerResponseDueAt: parseDate(details.seller_response_due_date),
      paypalCreatedAt: parseDate(details.create_time),
      paypalUpdatedAt: parseDate(details.update_time),
      resolvedAt: resolved ? prior?.resolvedAt ?? parseDate(details.update_time) ?? new Date() : null
    };
    const record = await tx.payPalDispute.upsert({ where: { paypalDisputeId }, update: data, create: { paypalDisputeId, ...data } });
    const orderLabel = order ? `order ${order.orderNumber}` : `capture ${captureId ?? "unknown"} (no matching order)`;
    const money = `${currency} ${(amountCents / 100).toFixed(2)}`;

    if (eventId) {
      await auditOnce(tx, {
        idempotencyKey: `paypal-dispute-event-${eventId}`,
        action: "DISPUTE_WEBHOOK",
        orderId: record.orderId,
        paypalDisputeId: record.id,
        details: { eventId, status: details.status, stage: details.dispute_life_cycle_stage ?? null, outcome }
      });
    }
    const opened = await auditOnce(tx, {
      idempotencyKey: `paypal-dispute-opened-${paypalDisputeId}`,
      action: "DISPUTE_OPENED",
      orderId: record.orderId,
      paypalDisputeId: record.id,
      details: { reason: details.reason ?? null, amountCents, stage: details.dispute_life_cycle_stage ?? null, channel: details.dispute_channel ?? null }
    });
    if (opened) {
      await notifyAdminsTx(tx, `${provider === "VENMO" ? "Venmo" : "PayPal"} dispute opened`,
        `Dispute ${paypalDisputeId} (${details.reason ?? "no reason"}, ${details.dispute_life_cycle_stage ?? "stage unknown"}) for ${money} on ${orderLabel}. Payouts for the order are frozen.` +
        (data.sellerResponseDueAt ? ` Seller response due ${data.sellerResponseDueAt.toISOString().slice(0, 10)}.` : ""));
      if (record.orderId && !resolved) {
        for (const userId of await vendorUserIds(tx, record.orderId)) {
          await tx.notification.create({ data: { userId, orderId: record.orderId, title: "Payout on hold", message: `The customer opened a payment dispute for ${orderLabel}. Your payout for this order is on hold until it is resolved.` } });
        }
      }
    }
    if (prior && prior.status !== details.status && !resolved) {
      const changed = await auditOnce(tx, {
        idempotencyKey: `paypal-dispute-status-${paypalDisputeId}-${details.status}-${details.update_time ?? ""}`,
        action: "DISPUTE_STATUS_CHANGED",
        orderId: record.orderId,
        paypalDisputeId: record.id,
        details: { from: prior.status, to: details.status, stage: details.dispute_life_cycle_stage ?? null }
      });
      if (changed) await notifyAdminsTx(tx, "PayPal dispute updated", `Dispute ${paypalDisputeId} on ${orderLabel} is now ${details.status.replaceAll("_", " ").toLowerCase()}${details.dispute_life_cycle_stage ? ` (${details.dispute_life_cycle_stage.toLowerCase()})` : ""}.`);
    }
    return record;
  });

  if (!resolved) return dispute;

  const outcomeClass = classifyDisputeOutcome(outcome);
  if (outcomeClass === "LOST") {
    if (!dispute.orderId) {
      await notifyAdmins("PayPal dispute lost without matching order", `Dispute ${paypalDisputeId} was lost but no GramerBazaar order matches capture ${captureId ?? "unknown"}. Reconcile manually.`);
      return dispute;
    }
    const requested = refundedCents > 0 ? refundedCents : amountCents;
    await reverseAndSettle({
      orderId: dispute.orderId,
      provider,
      source: "DISPUTE_LOST",
      idempotencyKey: `paypal-dispute:${paypalDisputeId}`,
      providerReference: paypalDisputeId,
      paypalDisputeId: dispute.id,
      requestedCents: requested,
      currency
    });
    await prisma.$transaction(async (tx) => {
      const added = await auditOnce(tx, { idempotencyKey: `paypal-dispute-resolved-${paypalDisputeId}`, action: "DISPUTE_RESOLVED_LOST", orderId: dispute.orderId, paypalDisputeId: dispute.id, details: { outcome, refundedCents } });
      if (added) await notifyAdminsTx(tx, "PayPal dispute lost", `Dispute ${paypalDisputeId} was resolved in the buyer's favour (${outcome}). The payment reversal has been applied.`);
    });
    return dispute;
  }

  // Won, covered by PayPal, or unknown outcome: release the hold.
  await prisma.$transaction(async (tx) => {
    const added = await auditOnce(tx, { idempotencyKey: `paypal-dispute-resolved-${paypalDisputeId}`, action: outcomeClass === "WON" ? "DISPUTE_RESOLVED_WON" : `DISPUTE_RESOLVED_${outcomeClass}`, orderId: dispute.orderId, paypalDisputeId: dispute.id, details: { outcome } });
    if (!added) return;
    const settledReversal = await tx.paymentReversal.findFirst({ where: { paypalDisputeId: dispute.id, status: "SETTLED" }, select: { id: true, amount: true } });
    if (settledReversal) {
      // A chargeback already took the money and reversed balances; PayPal has now returned it.
      await auditOnce(tx, { idempotencyKey: `paypal-dispute-restore-review-${paypalDisputeId}`, action: "REVERSAL_RESTORE_REVIEW_REQUIRED", orderId: dispute.orderId, paypalDisputeId: dispute.id, paymentReversalId: settledReversal.id, details: { outcome } });
      await notifyAdminsTx(tx, "PayPal dispute won after chargeback", `Dispute ${paypalDisputeId} was resolved in your favour (${outcome}) after a reversal of ${settledReversal.amount.toFixed(2)} was applied. Confirm the funds were returned in PayPal, then restore the vendor earnings manually. Payouts are no longer frozen.`);
    } else {
      await notifyAdminsTx(tx, outcomeClass === "COVERED_BY_PAYPAL" ? "PayPal dispute covered by PayPal" : "PayPal dispute resolved",
        `Dispute ${paypalDisputeId} was resolved (${outcome ?? "no outcome"}). The payout hold is released and the normal payout workflow resumes.` +
        (outcomeClass === "UNKNOWN" ? " Review the outcome in PayPal." : ""));
    }
    if (dispute.orderId) {
      for (const userId of await vendorUserIds(tx, dispute.orderId)) {
        await tx.notification.create({ data: { userId, orderId: dispute.orderId, title: "Payout hold released", message: "The customer's payment dispute was resolved. Your payout continues on the normal schedule." } });
      }
    }
  });
  return dispute;
}

async function reverseAndSettle(input: {
  orderId: string;
  provider: PaymentProvider;
  source: ReversalSource;
  idempotencyKey: string;
  providerReference: string;
  paypalDisputeId: string | null;
  requestedCents: number;
  currency: string;
}) {
  const reversal = await ensurePaymentReversal(input);
  try {
    return await settlePaymentReversal(reversal.id);
  } catch (error) {
    console.error("Payment reversal settlement failed.", { reversalId: reversal.id, error });
    await prisma.$transaction(async (tx) => {
      const added = await auditOnce(tx, {
        idempotencyKey: `reversal-failed-${reversal.id}-${new Date().toISOString().slice(0, 13)}`,
        action: "REVERSAL_SETTLEMENT_FAILED",
        orderId: input.orderId,
        paymentReversalId: reversal.id,
        paypalDisputeId: input.paypalDisputeId,
        details: { message: error instanceof Error ? error.message.slice(0, 500) : "Unknown error" }
      });
      if (added) await notifyAdminsTx(tx, "Payment reversal needs attention", `Reversal ${input.providerReference} could not be applied: ${error instanceof Error ? error.message.slice(0, 300) : "Unknown error"}. PayPal will retry the webhook.`);
    });
    throw error;
  }
}

/**
 * Money taken back from a capture outside our refund workflows: a chargeback/reversal or a refund
 * issued in the PayPal dashboard. If PayPal has a dispute on the capture, the reversal is keyed to
 * that dispute, so the dispute's own resolution cannot reverse the same money again.
 */
export async function recordCaptureMoneyBack(input: {
  kind: "REVERSED" | "REFUNDED";
  captureId: string;
  providerEventResourceId: string;
  amountCents: number | null;
  eventId: string;
}) {
  const order = await prisma.order.findUnique({
    where: { paymentTransactionId: input.captureId },
    select: { id: true, orderNumber: true, total: true, currency: true, paymentProvider: true }
  });
  if (!order) {
    console.warn("PayPal money-back event for an unknown capture.", { captureId: input.captureId, kind: input.kind });
    return;
  }
  const disputes = await listPayPalDisputesForCapture(input.captureId);
  let disputeRecordId: string | null = null;
  let disputeId: string | null = null;
  if (disputes.length) {
    disputeId = disputes[0].dispute_id;
    const record = await syncPayPalDispute(disputeId, input.eventId);
    disputeRecordId = record.id;
  }
  const requestedCents = input.amountCents ?? Math.round(Number(order.total) * 100);
  await reverseAndSettle({
    orderId: order.id,
    provider: providerOf(order.paymentProvider),
    source: disputeId && input.kind === "REFUNDED" ? "DISPUTE_LOST" : input.kind === "REVERSED" ? "CAPTURE_REVERSED" : "PROVIDER_REFUND",
    idempotencyKey: disputeId ? `paypal-dispute:${disputeId}` : `paypal-${input.kind === "REVERSED" ? "reversal" : "refund"}:${input.providerEventResourceId}`,
    providerReference: disputeId ?? input.providerEventResourceId,
    paypalDisputeId: disputeRecordId,
    requestedCents,
    currency: order.currency
  });
}


/**
 * Cron backstop: re-sync open disputes from PayPal (catches a missed RESOLVED webhook) and retry
 * reversals whose settlement failed. Idempotent like the webhook path.
 */
export async function reconcilePayPalDisputes() {
  const [openDisputes, pendingReversals] = await Promise.all([
    prisma.payPalDispute.findMany({ where: { status: { not: "RESOLVED" } }, select: { paypalDisputeId: true }, take: 100 }),
    prisma.paymentReversal.findMany({ where: { status: "PENDING" }, select: { id: true }, take: 100 })
  ]);
  const result = { disputesChecked: openDisputes.length, reversalsRetried: 0, errors: 0 };
  for (const dispute of openDisputes) {
    try {
      await syncPayPalDispute(dispute.paypalDisputeId, null);
    } catch (error) {
      result.errors++;
      console.error("PayPal dispute reconciliation failed.", { disputeId: dispute.paypalDisputeId, error });
    }
  }
  for (const reversal of pendingReversals) {
    try {
      if (await settlePaymentReversal(reversal.id)) result.reversalsRetried++;
    } catch (error) {
      result.errors++;
      console.error("Payment reversal retry failed.", { reversalId: reversal.id, error });
    }
  }
  return result;
}
