/** Cash on Delivery settlement rules (pure; no database). See cod-settlement.ts. */
import type { Prisma } from "@prisma/client";

export class CodSettlementError extends Error {
  constructor(message: string) { super(message); this.name = "CodSettlementError"; }
}

/** Order statuses in which the courier can have collected the cash (shipped or delivered, not closed). */
export const COD_SETTLEABLE_STATUSES = ["SHIPPED", "DELIVERED", "DELIVERY_PENDING_CONFIRMATION", "RETURN_WINDOW_ACTIVE"] as const;

export const COD_COURIERS = ["Steadfast Courier", "Pathao Courier", "RedX", "Paperfly", "eCourier", "Sundarban Courier", "Other"] as const;

export type CodLineInput = { orderNumber: string; amountCollected: number; courierCharges: number; amountReceived: number };
export type CodSettlementInput = { courier: string; reference: string; settledAt: Date; note?: string | null; lines: CodLineInput[] };

const cents = (value: number | Prisma.Decimal | string) => Math.round(Number(value) * 100);
export const normaliseReference = (value: string) => value.trim().replace(/\s+/g, " ").toUpperCase();

/** Pure checks for one line against its order (null = OK). */
export function codLineProblem(line: CodLineInput, order: { orderNumber: string; paymentMethod: string; paymentStatus: string; status: string; total: number | Prisma.Decimal; currency: string; settled: boolean } | null) {
  if (!order) return `Order ${line.orderNumber} was not found.`;
  if (order.paymentMethod !== "CASH_ON_DELIVERY") return `Order ${order.orderNumber} is not a Cash on Delivery order.`;
  if (order.settled) return `Order ${order.orderNumber} is already in a courier settlement.`;
  if (order.paymentStatus !== "PENDING") return `Order ${order.orderNumber} is not waiting for payment (${order.paymentStatus}).`;
  if (!(COD_SETTLEABLE_STATUSES as readonly string[]).includes(order.status)) return `Order ${order.orderNumber} is ${order.status}: only shipped or delivered orders can have been collected by the courier.`;
  if (order.currency !== "BDT") return `Order ${order.orderNumber} is not in BDT.`;
  for (const [label, value] of [["Amount collected", line.amountCollected], ["Courier charges", line.courierCharges], ["Amount received", line.amountReceived]] as const) {
    if (!Number.isFinite(value) || value < 0 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) return `${order.orderNumber}: ${label} must be a positive amount in Taka (up to 2 decimals).`;
  }
  if (cents(line.amountCollected) !== cents(order.total)) return `${order.orderNumber}: the courier must collect the full COD amount ৳${Number(order.total).toFixed(2)}, but ৳${line.amountCollected.toFixed(2)} was entered. Partial collections need manual review.`;
  if (cents(line.courierCharges) > cents(line.amountCollected)) return `${order.orderNumber}: courier charges are higher than the amount collected.`;
  if (cents(line.amountCollected) - cents(line.courierCharges) !== cents(line.amountReceived)) return `${order.orderNumber}: amount received must equal amount collected − courier charges (৳${((cents(line.amountCollected) - cents(line.courierCharges)) / 100).toFixed(2)}).`;
  return null;
}

