/**
 * CJ profit & cost reporting (admin only).
 * Revenue = what customers paid for CJ items (shipping is included in CJ product prices).
 * Cost    = what CJ charged (products + postage). Gross profit = revenue − cost.
 * Payment-processor fees are not included (they are on the Payments reports).
 */
import type { PrismaClient } from "@prisma/client";

const money = (value: number) => Math.round(value * 100) / 100;
export const PAID_CJ_STATUSES = ["PAID", "PROCESSING", "SHIPPED", "DELIVERED"] as const;

export type CjProfitRow = { cjOrderRowId: string; orderNumber: string; paidAt: Date | null; status: string; customerAmount: number; cjCost: number; profit: number; marginPercent: number | null; refunded: boolean; sandbox: boolean };

export function profitOf(customerAmount: number, cjCost: number | null) {
  if (cjCost === null) return { profit: null, marginPercent: null };
  const profit = money(customerAmount - cjCost);
  return { profit, marginPercent: customerAmount > 0 ? Math.round((profit / customerAmount) * 1000) / 10 : null };
}

export async function cjProfitReport(db: PrismaClient, range: { from: Date; to: Date; includeSandbox?: boolean }) {
  const rows = await db.cjOrder.findMany({
    where: { status: { in: [...PAID_CJ_STATUSES] }, paidAt: { gte: range.from, lt: range.to }, ...(range.includeSandbox ? {} : { isSandbox: false }) },
    orderBy: { paidAt: "asc" },
    select: { id: true, status: true, paidAt: true, customerAmount: true, cjCost: true, isSandbox: true, order: { select: { orderNumber: true, paymentStatus: true } } }
  });
  const detail: CjProfitRow[] = rows.map((row) => {
    const customerAmount = Number(row.customerAmount);
    const cjCost = Number(row.cjCost ?? 0);
    const { profit, marginPercent } = profitOf(customerAmount, cjCost);
    return { cjOrderRowId: row.id, orderNumber: row.order.orderNumber, paidAt: row.paidAt, status: row.status, customerAmount, cjCost, profit: profit ?? 0, marginPercent, refunded: row.order.paymentStatus === "REFUNDED", sandbox: row.isSandbox };
  });
  const sum = (pick: (row: CjProfitRow) => number) => money(detail.reduce((total, row) => total + pick(row), 0));
  const revenue = sum((row) => row.customerAmount);
  const cost = sum((row) => row.cjCost);
  const byDay = new Map<string, { day: string; orders: number; revenue: number; cost: number; profit: number }>();
  for (const row of detail) {
    const day = (row.paidAt ?? new Date(0)).toISOString().slice(0, 10);
    const bucket = byDay.get(day) ?? { day, orders: 0, revenue: 0, cost: 0, profit: 0 };
    bucket.orders += 1; bucket.revenue = money(bucket.revenue + row.customerAmount); bucket.cost = money(bucket.cost + row.cjCost); bucket.profit = money(bucket.profit + row.profit);
    byDay.set(day, bucket);
  }
  const open = await db.cjOrder.aggregate({ where: { status: { in: ["CREATED", "APPROVED", "NEEDS_ATTENTION", "PAY_UNCONFIRMED"] }, ...(range.includeSandbox ? {} : { isSandbox: false }) }, _sum: { cjCost: true, customerAmount: true }, _count: true });
  return {
    orders: detail.length, revenue, cost, profit: money(revenue - cost),
    marginPercent: revenue > 0 ? Math.round(((revenue - cost) / revenue) * 1000) / 10 : null,
    lossOrders: detail.filter((row) => row.profit < 0).length,
    refundedAfterPaying: detail.filter((row) => row.refunded),
    awaitingPayment: { orders: open._count, cjCost: money(Number(open._sum.cjCost ?? 0)), customerAmount: money(Number(open._sum.customerAmount ?? 0)) },
    byDay: [...byDay.values()],
    detail
  };
}

export function cjProfitCsv(detail: CjProfitRow[]) {
  const escape = (value: unknown) => {
    const text = value === null || value === undefined ? "" : String(value);
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const header = ["Order number", "Paid to CJ", "Status", "Customer paid (USD)", "CJ cost (USD)", "Gross profit (USD)", "Margin %", "Customer refunded", "Sandbox"];
  const lines = detail.map((row) => [row.orderNumber, row.paidAt?.toISOString() ?? "", row.status, row.customerAmount.toFixed(2), row.cjCost.toFixed(2), row.profit.toFixed(2), row.marginPercent ?? "", row.refunded ? "yes" : "no", row.sandbox ? "yes" : "no"].map(escape).join(","));
  return [header.join(","), ...lines].join("\n") + "\n";
}

export function parseReportRange(searchParams: { from?: string | null; to?: string | null }, now = new Date()) {
  const valid = (value?: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? new Date(`${value}T00:00:00Z`) : null);
  const to = valid(searchParams.to) ? new Date(valid(searchParams.to)!.getTime() + 86_400_000) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const from = valid(searchParams.from) ?? new Date(to.getTime() - 30 * 86_400_000);
  return { from: from < to ? from : new Date(to.getTime() - 86_400_000), to };
}
