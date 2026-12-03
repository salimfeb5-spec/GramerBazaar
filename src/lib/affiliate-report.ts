export type AffiliateReportRow = {
  code: string;
  clicks: number;
  createdAt: Date;
  product: { name: string } | null;
  vendor: { name: string } | null;
};

function csvCell(value: string) {
  const safe = /^[\t\r\n]|^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function affiliateLinksCsv(rows: AffiliateReportRow[]) {
  const lines = [
    ["Type", "Name", "Referral path", "Visits", "Created at (UTC)"],
    ...rows.map((row) => [
      row.product ? "Product" : "Shop",
      row.product?.name ?? row.vendor?.name ?? "",
      `/r/${row.code}`,
      String(row.clicks),
      row.createdAt.toISOString()
    ])
  ];
  return `${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

export function affiliateRevenueCsv(rows: AffiliateRevenueRow[]) {
  const lines = [
    ["Order", "Order date (UTC)", "Payment status", "Product", "Quantity", "Currency", "Unit price", "Gross item sales before refunds"],
    ...rows.map((row) => [
      row.orderNumber, row.createdAt.toISOString(), row.paymentStatus, row.productName,
      String(row.quantity), row.currency, row.unitPrice, row.gross
    ])
  ];
  return `${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
import type { AffiliateRevenueRow } from "./affiliate-revenue";
