import { MARKET_LOCALE, MARKET_TIMEZONE, MARKET_TIMEZONE_LABEL } from "@/lib/market";
/** Admin labels for CJ order statuses. */
export const CJ_ORDER_STATUS_LABELS: Record<string, string> = {
  QUEUED: "Queued for CJ",
  CREATING: "Creating in CJ",
  CREATED: "Awaiting approval",
  APPROVED: "Approved — ready to pay",
  PAYING: "Payment in progress",
  PAY_UNCONFIRMED: "Payment unconfirmed — resync",
  PAID: "Paid — CJ processing",
  PROCESSING: "Processing at CJ",
  SHIPPED: "Shipped",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
  NEEDS_ATTENTION: "Needs attention"
};

export const CJ_ORDER_FILTERS: Array<{ key: string; label: string; statuses: string[] }> = [
  { key: "approval", label: "Awaiting approval", statuses: ["CREATED"] },
  { key: "pay", label: "Ready to pay", statuses: ["APPROVED"] },
  { key: "failed", label: "Failed / needs attention", statuses: ["NEEDS_ATTENTION", "PAY_UNCONFIRMED", "PAYING"] },
  { key: "queued", label: "Queued", statuses: ["QUEUED", "CREATING"] },
  { key: "paid", label: "Paid", statuses: ["PAID", "PROCESSING"] },
  { key: "shipped", label: "Shipped", statuses: ["SHIPPED"] },
  { key: "delivered", label: "Delivered", statuses: ["DELIVERED"] },
  { key: "cancelled", label: "Cancelled", statuses: ["CANCELLED"] },
  { key: "all", label: "All", statuses: [] }
];

export const fmtEt = (date: Date | null | undefined) => date ? `${date.toLocaleString(MARKET_LOCALE, { dateStyle: "medium", timeStyle: "short", timeZone: MARKET_TIMEZONE })} ${MARKET_TIMEZONE_LABEL}` : "—";
export const usd = (value: number | null | undefined) => value === null || value === undefined ? "—" : `$${Number(value).toFixed(2)}`;
