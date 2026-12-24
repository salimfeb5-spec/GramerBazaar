/** Which orders staff are told about (no database access, so it is easy to test). */
const BLOCKED_ORDER_STATUSES = new Set(["CANCELLED", "REFUNDED"]);
const BLOCKED_PAYMENT_STATUSES = new Set(["FAILED", "REFUNDED"]);

export function isOrderConfirmedForStaff(order: { status: string; paymentStatus: string; paymentMethod: string }) {
  if (BLOCKED_ORDER_STATUSES.has(order.status) || BLOCKED_PAYMENT_STATUSES.has(order.paymentStatus)) return false;
  return order.paymentStatus === "PAID" || order.paymentMethod === "CASH_ON_DELIVERY";
}

export function paymentStatusText(order: { paymentStatus: string; paymentMethod: string }) {
  if (order.paymentStatus === "PAID") return "Paid";
  if (order.paymentMethod === "CASH_ON_DELIVERY") return "Cash on Delivery (collect on delivery)";
  return order.paymentStatus;
}
