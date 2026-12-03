export const supportCategories = [
  ["ORDER_PROBLEM", "Order Problem"],
  ["SHIPPING_PROBLEM", "Shipping Problem"],
  ["RETURN_PROBLEM", "Return Problem"],
  ["PAYMENT_PROBLEM", "Payment Problem"],
  ["VENDOR_SUPPORT", "Vendor Support"],
  ["TECHNICAL_SUPPORT", "Technical Support"],
  ["OTHER", "Other"]
] as const;

export const supportStatuses = ["NEW", "OPEN", "IN_PROGRESS", "WAITING_CUSTOMER", "RESOLVED", "CLOSED"] as const;
export type SupportStatusValue = typeof supportStatuses[number];

export function categoryLabel(category: string) {
  return supportCategories.find(([value]) => value === category)?.[1] ?? category;
}

export function statusLabel(status: string) {
  return status.replaceAll("_", " ");
}
