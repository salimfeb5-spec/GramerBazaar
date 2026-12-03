const staticPages = new Set([
  "/", "/account", "/account/addresses", "/account/notifications", "/account/profile", "/account/returns", "/account/wishlist",
  "/admin", "/admin/ai", "/admin/analytics", "/admin/commissions", "/admin/homepage", "/admin/login", "/admin/orders", "/admin/products", "/admin/profile", "/admin/returns", "/admin/support", "/admin/users", "/admin/vendors",
  "/cart", "/checkout", "/order-status", "/forgot-password", "/help", "/login", "/orders", "/register", "/reset-password", "/search", "/support", "/verify-email",
  "/vendor", "/vendor/analytics", "/vendor/earnings", "/vendor/notifications", "/vendor/orders", "/vendor/products", "/vendor/products/new", "/vendor/profile", "/vendor/register", "/vendor/returns", "/vendor/shipping", "/vendors"
]);

const dynamicPages: Array<[RegExp, string]> = [
  [/^\/categories\/[^/]+$/, "/categories/[slug]"],
  [/^\/products\/[^/]+$/, "/products/[slug]"],
  [/^\/vendors\/[^/]+$/, "/vendors/[slug]"],
  [/^\/info\/[^/]+$/, "/info/[slug]"],
  [/^\/orders\/[^/]+$/, "/orders/[orderId]"],
  [/^\/order-status\/[^/]+$/, "/order-status/[orderId]"],
  [/^\/support\/[^/]+$/, "/support/[ticketId]"],
  [/^\/admin\/support\/[^/]+$/, "/admin/support/[ticketId]"],
  [/^\/vendor\/orders\/[^/]+\/label$/, "/vendor/orders/[orderId]/label"],
  [/^\/vendor\/orders\/[^/]+\/packing-slip$/, "/vendor/orders/[orderId]/packing-slip"],
  [/^\/vendor\/orders\/[^/]+$/, "/vendor/orders/[orderId]"],
  [/^\/vendor\/products\/[^/]+\/edit$/, "/vendor/products/[productId]/edit"],
  [/^\/vendor\/products\/[^/]+$/, "/vendor/products/[productId]"]
];

export function analyticsPath(pathname: string) {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (staticPages.has(path)) return path;
  return dynamicPages.find(([pattern]) => pattern.test(path))?.[1] ?? "/other";
}
