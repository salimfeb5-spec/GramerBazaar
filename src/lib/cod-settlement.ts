/**
 * Cash on Delivery settlement (GramerBazaar courier account).
 *
 *   courier delivers → collects cash → pays GramerBazaar (minus its delivery/COD charges)
 *   Master Admin records the courier payment (RECORDED) → checks it → confirms (CONFIRMED)
 *   confirmation → COD orders PAID → ledger, vendor earnings and HELD vendor payouts
 *   → existing return window + payout hold → PAYOUT_READY → manual payout with a transaction reference
 *
 * Rules:
 *   - Delivered status never marks an order paid; only a confirmed settlement does.
 *   - One settlement per courier reference (unique), one settlement line per order (unique).
 *   - The amount collected must equal the order's COD total; received = collected − courier charges.
 *   - Courier charges are a GramerBazaar expense: never deducted from vendor earnings.
 *   - The delivery fee the customer paid stays with GramerBazaar (it paid the courier): not added to vendor payouts.
 *   - Supplier-sourced items never create vendor payouts (supplier-payout.ts).
 *   - Confirmed settlements cannot be edited or voided; only RECORDED ones can be voided.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { accrueAffiliateOrder } from "@/lib/affiliate-accrual";
import { allocateVendorPayouts } from "@/lib/order-payment-completion";
import { recordOrderEarnings } from "@/lib/payout-management";
import { recordPaidOrderLedger } from "@/lib/return-workflow";

export { CodSettlementError, codLineProblem, COD_COURIERS, COD_SETTLEABLE_STATUSES, normaliseReference, type CodLineInput, type CodSettlementInput } from "@/lib/cod-rules";
import { CodSettlementError, codLineProblem, COD_SETTLEABLE_STATUSES, normaliseReference, type CodSettlementInput } from "@/lib/cod-rules";

const cents = (value: number | Prisma.Decimal | string) => Math.round(Number(value) * 100);
const money = (value: number) => new Prisma.Decimal((Math.round(value * 100) / 100).toFixed(2));

async function audit(db: Pick<PrismaClient, "paymentAuditEvent">, action: string, key: string, details: Prisma.InputJsonValue, orderId?: string | null) {
  await db.paymentAuditEvent.create({ data: { action, idempotencyKey: key, details, orderId: orderId ?? null } });
}

/** Step 1: record a courier settlement (nothing is marked paid yet). */
export async function recordCodSettlement(db: PrismaClient, input: CodSettlementInput, actorId: string) {
  const courier = input.courier.trim();
  const reference = normaliseReference(input.reference);
  if (courier.length < 2 || courier.length > 60) throw new CodSettlementError("Enter the courier name.");
  if (!/^[A-Z0-9][A-Z0-9 _./#-]{2,79}$/.test(reference)) throw new CodSettlementError("Enter the courier's settlement reference (3–80 letters, numbers, - _ . / #).");
  if (Number.isNaN(input.settledAt.getTime()) || input.settledAt.getTime() > Date.now() + 86_400_000) throw new CodSettlementError("Enter the settlement date (not in the future).");
  if (!input.lines.length || input.lines.length > 200) throw new CodSettlementError("Add between 1 and 200 orders.");
  const numbers = input.lines.map((line) => line.orderNumber.trim());
  if (new Set(numbers).size !== numbers.length) throw new CodSettlementError("The same order appears twice in this settlement.");
  if (await db.codSettlement.findUnique({ where: { courier_reference: { courier, reference } } })) throw new CodSettlementError(`Settlement reference ${reference} for ${courier} was already recorded.`);

  const orders = await db.order.findMany({ where: { orderNumber: { in: numbers } }, select: { id: true, orderNumber: true, paymentMethod: true, paymentStatus: true, status: true, total: true, currency: true, createdAt: true, codSettlementLine: { select: { id: true } } } });
  const byNumber = new Map(orders.map((order) => [order.orderNumber, order]));
  const problems = input.lines.flatMap((line) => {
    const order = byNumber.get(line.orderNumber.trim()) ?? null;
    const problem = codLineProblem(line, order ? { ...order, settled: Boolean(order.codSettlementLine) } : null);
    return problem ? [problem] : order && input.settledAt < new Date(order.createdAt.getTime() - 86_400_000) ? [`${order.orderNumber}: the settlement date is before the order date.`] : [];
  });
  if (problems.length) throw new CodSettlementError(problems.join("\n"));

  const totals = input.lines.reduce((sum, line) => ({ collected: sum.collected + cents(line.amountCollected), charges: sum.charges + cents(line.courierCharges), received: sum.received + cents(line.amountReceived) }), { collected: 0, charges: 0, received: 0 });
  try {
    return await db.$transaction(async (tx) => {
      const settlement = await tx.codSettlement.create({
        data: {
          courier, reference, settledAt: input.settledAt, note: input.note?.trim().slice(0, 500) || null, recordedById: actorId,
          totalCollected: money(totals.collected / 100), totalCharges: money(totals.charges / 100), totalReceived: money(totals.received / 100),
          lines: { create: input.lines.map((line) => ({ orderId: byNumber.get(line.orderNumber.trim())!.id, expectedAmount: new Prisma.Decimal(byNumber.get(line.orderNumber.trim())!.total), amountCollected: money(line.amountCollected), courierCharges: money(line.courierCharges), amountReceived: money(line.amountReceived) })) }
        }
      });
      await audit(tx, "COD_SETTLEMENT_RECORDED", `cod-settlement-recorded-${settlement.id}`, { settlementId: settlement.id, courier, reference, orders: numbers, totalReceived: totals.received / 100, actorId });
      return settlement;
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002") throw new CodSettlementError("This settlement reference or one of these orders was just recorded by someone else.");
    throw error;
  }
}

/** Ledger, vendor earnings and HELD payouts for one confirmed line. Idempotent (safe to retry). */
export async function accountCodLine(db: PrismaClient, lineId: string) {
  const line = await db.codSettlementLine.findUniqueOrThrow({ where: { id: lineId }, include: { settlement: { select: { status: true, reference: true } }, order: { select: { id: true, orderNumber: true, paymentStatus: true } } } });
  if (line.settlement.status !== "CONFIRMED" || line.order.paymentStatus !== "PAID") throw new CodSettlementError("Only confirmed settlements of paid orders can be accounted.");
  if (line.accountedAt) return false;
  const shipping = { vendorShipping: false };
  await recordPaidOrderLedger(line.order.id, `cod:${line.settlement.reference}`, shipping);
  await allocateVendorPayouts(line.order.id, line.order.orderNumber, shipping);
  await recordOrderEarnings(line.order.id, shipping);
  await db.codSettlementLine.update({ where: { id: line.id }, data: { accountedAt: new Date() } });
  return true;
}

/**
 * Step 2: Master Admin confirms GramerBazaar received the money. Re-checks every order, marks all of
 * them PAID in one transaction (or none), then creates the accounting. A second confirmation is refused.
 */
export async function confirmCodSettlement(db: PrismaClient, settlementId: string, actorId: string) {
  const settlement = await db.codSettlement.findUnique({ where: { id: settlementId }, include: { lines: { include: { order: { select: { id: true, orderNumber: true, paymentMethod: true, paymentStatus: true, status: true, total: true, currency: true, affiliateAccountingEnabled: true } } } } } });
  if (!settlement) throw new CodSettlementError("Settlement not found.");
  if (settlement.status !== "RECORDED") throw new CodSettlementError(settlement.status === "CONFIRMED" ? "This settlement was already confirmed." : "This settlement was voided.");
  const problems = settlement.lines.flatMap((line) => {
    const problem = codLineProblem({ orderNumber: line.order.orderNumber, amountCollected: Number(line.amountCollected), courierCharges: Number(line.courierCharges), amountReceived: Number(line.amountReceived) }, { ...line.order, settled: false });
    return problem ? [problem] : [];
  });
  if (problems.length) throw new CodSettlementError(`Cannot confirm:\n${problems.join("\n")}`);
  const confirmedAt = new Date();

  await db.$transaction(async (tx) => {
    const claimed = await tx.codSettlement.updateMany({ where: { id: settlement.id, status: "RECORDED" }, data: { status: "CONFIRMED", confirmedById: actorId, confirmedAt } });
    if (claimed.count !== 1) throw new CodSettlementError("This settlement was already confirmed or voided.");
    for (const line of settlement.lines) {
      const updated = await tx.order.updateMany({
        where: { id: line.order.id, paymentMethod: "CASH_ON_DELIVERY", paymentStatus: "PENDING", status: { in: [...COD_SETTLEABLE_STATUSES] } },
        // Only the payment changes: the delivery status (return window etc.) stays as it is.
        data: { paymentStatus: "PAID", paidAt: confirmedAt, paymentTransactionId: `COD-${settlement.id}-${line.order.orderNumber}`, paymentMethodDetail: `cod:${settlement.courier}`.slice(0, 120) }
      });
      if (updated.count !== 1) throw new CodSettlementError(`Order ${line.order.orderNumber} changed while confirming; nothing was confirmed.`);
      // Same order of operations as an online payment: affiliate accrual before any ledger/payout rows.
      if (line.order.affiliateAccountingEnabled) await accrueAffiliateOrder(tx, line.order.id);
      await audit(tx, "COD_PAYMENT_CONFIRMED", `cod-payment-confirmed-${line.order.id}`, { settlementId: settlement.id, courier: settlement.courier, reference: settlement.reference, amountCollected: Number(line.amountCollected), courierCharges: Number(line.courierCharges), amountReceived: Number(line.amountReceived), actorId }, line.order.id);
    }
    await audit(tx, "COD_SETTLEMENT_CONFIRMED", `cod-settlement-confirmed-${settlement.id}`, { settlementId: settlement.id, orders: settlement.lines.length, totalReceived: Number(settlement.totalReceived), actorId });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 30_000 });

  let accounted = 0; const failures: string[] = [];
  for (const line of settlement.lines) {
    try { if (await accountCodLine(db, line.id)) accounted += 1; } catch (error) { failures.push(`${line.order.orderNumber}: ${error instanceof Error ? error.message : "accounting failed"}`); }
  }
  return { orders: settlement.lines.length, accounted, failures };
}

/** Retry accounting for confirmed lines that did not finish (idempotent). */
export async function reaccountCodSettlement(db: PrismaClient, settlementId: string) {
  const lines = await db.codSettlementLine.findMany({ where: { settlementId, accountedAt: null, settlement: { status: "CONFIRMED" } }, select: { id: true } });
  let accounted = 0;
  for (const line of lines) if (await accountCodLine(db, line.id)) accounted += 1;
  return { accounted };
}

/** Void a RECORDED (unconfirmed) settlement: its orders can be settled again. Confirmed ones cannot be voided. */
export async function voidCodSettlement(db: PrismaClient, settlementId: string, actorId: string, reason: string) {
  const why = reason.trim();
  if (why.length < 3) throw new CodSettlementError("Enter a reason.");
  return db.$transaction(async (tx) => {
    const settlement = await tx.codSettlement.findUnique({ where: { id: settlementId }, include: { lines: { include: { order: { select: { orderNumber: true } } } } } });
    if (!settlement) throw new CodSettlementError("Settlement not found.");
    if (settlement.status !== "RECORDED") throw new CodSettlementError("Only settlements that are not yet confirmed can be voided.");
    const snapshot = settlement.lines.map((line) => ({ orderNumber: line.order.orderNumber, amountCollected: Number(line.amountCollected), courierCharges: Number(line.courierCharges), amountReceived: Number(line.amountReceived) }));
    const claimed = await tx.codSettlement.updateMany({ where: { id: settlementId, status: "RECORDED" }, data: { status: "VOID", voidedById: actorId, voidedAt: new Date(), voidReason: why.slice(0, 300), voidedLines: snapshot } });
    if (claimed.count !== 1) throw new CodSettlementError("This settlement was changed by someone else.");
    await tx.codSettlementLine.deleteMany({ where: { settlementId } });
    await audit(tx, "COD_SETTLEMENT_VOIDED", `cod-settlement-voided-${settlementId}`, { settlementId, reason: why.slice(0, 300), lines: snapshot, actorId });
    return { voided: snapshot.length };
  });
}
