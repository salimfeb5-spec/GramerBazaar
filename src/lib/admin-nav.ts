/**
 * Admin / Sub-Admin dashboard navigation, grouped into sections.
 * Owner-only pages (admin-roles.ts OWNER_ONLY_ADMIN_ROUTES) are hidden from Sub-Admins.
 */
import { OWNER_ONLY_ADMIN_ROUTES } from "@/lib/admin-roles";

export type AdminNavIcon =
  | "overview" | "analytics" | "ai" | "orders" | "returns" | "disputes" | "health" | "coupon" | "support" | "paymentSettings" | "codSettlements"
  | "users" | "vendors" | "stores" | "affiliates" | "affiliatePayouts" | "payouts" | "settings" | "subAdmins"
  | "products" | "addProduct" | "categories" | "approvals" | "shipping" | "cj" | "dropbazar" | "dropshippingBd" | "resellapi" | "merchant"
  | "homepage" | "marketing" | "social" | "reviews" | "audit" | "security" | "password";

export type AdminNavItem = { href: string; label: string; icon: AdminNavIcon };
export type AdminNavGroup = { id: string; label: string; items: AdminNavItem[] };

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  { id: "dashboard", label: "Dashboard", items: [
    { href: "/admin", label: "Overview", icon: "overview" },
    { href: "/admin/analytics", label: "Analytics", icon: "analytics" },
    { href: "/admin/ai", label: "AI Assistant", icon: "ai" }
  ] },
  { id: "orders", label: "Orders & Customers", items: [
    { href: "/admin/orders", label: "Orders", icon: "orders" },
    { href: "/admin/returns", label: "Returns & Disputes", icon: "returns" },
    { href: "/admin/payment-disputes", label: "Payment Disputes", icon: "disputes" },
    { href: "/admin/payment-settings", label: "Payment Settings", icon: "paymentSettings" },
    { href: "/admin/cod-settlements", label: "COD Settlements", icon: "codSettlements" },
    { href: "/admin/payments-health", label: "Payments Health", icon: "health" },
    { href: "/admin/coupons", label: "Coupon", icon: "coupon" },
    { href: "/admin/support", label: "Support Center", icon: "support" }
  ] },
  { id: "marketplace", label: "Marketplace", items: [
    { href: "/admin/users", label: "Users", icon: "users" },
    { href: "/admin/vendors", label: "Vendors", icon: "vendors" },
    { href: "/admin/stores", label: "Stores", icon: "stores" },
    { href: "/admin/affiliates", label: "Affiliates", icon: "affiliates" },
    { href: "/admin/affiliate-payouts", label: "Affiliate Payouts", icon: "affiliatePayouts" },
    { href: "/admin/payouts", label: "Payout management", icon: "payouts" },
    { href: "/admin/commissions", label: "Marketplace Settings", icon: "settings" },
    { href: "/admin/settings/sub-admins", label: "Sub-Admins", icon: "subAdmins" }
  ] },
  { id: "products", label: "Products & Fulfillment", items: [
    { href: "/admin/catalog", label: "Products", icon: "products" },
    { href: "/admin/catalog/new", label: "Add Product", icon: "addProduct" },
    { href: "/admin/categories", label: "Categories", icon: "categories" },
    { href: "/admin/products", label: "Product approvals", icon: "approvals" },
    { href: "/admin/shipping-readiness", label: "Shipping Readiness", icon: "shipping" },
    { href: "/admin/cj", label: "CJ Shipping", icon: "cj" },
    { href: "/admin/dropbazar", label: "DropBazar BD", icon: "dropbazar" },
    { href: "/admin/dropshipping-bd", label: "Dropshipping.com.bd", icon: "dropshippingBd" },
    { href: "/admin/resellapi", label: "ResellAPI", icon: "resellapi" },
    { href: "/admin/marketing/google-merchant", label: "Google Merchant", icon: "merchant" }
  ] },
  { id: "content", label: "Marketing & Content", items: [
    { href: "/admin/homepage", label: "Homepage", icon: "homepage" },
    { href: "/admin/marketing", label: "Marketing", icon: "marketing" },
    { href: "/admin/social", label: "Social Media", icon: "social" },
    { href: "/admin/reviews", label: "Review Approvals", icon: "reviews" }
  ] },
  { id: "security", label: "Security", items: [
    { href: "/admin/security-audit", label: "Security Audit", icon: "audit" },
    { href: "/account/security", label: "My Security", icon: "security" },
    { href: "/admin/change-password", label: "Change Password", icon: "password" }
  ] }
];

const ownerOnly: ReadonlySet<string> = new Set(OWNER_ONLY_ADMIN_ROUTES);

/** The groups this admin may see (Sub-Admins: without owner-only pages). */
export function adminNavFor(isOwner: boolean): AdminNavGroup[] {
  return ADMIN_NAV_GROUPS.map((group) => ({ ...group, items: group.items.filter((item) => isOwner || !ownerOnly.has(item.href)) })).filter((group) => group.items.length);
}

/** The nav item a path belongs to (longest matching href). */
export function activeAdminHref(pathname: string, groups: AdminNavGroup[]) {
  let best = "";
  for (const item of groups.flatMap((group) => group.items)) {
    if ((pathname === item.href || pathname.startsWith(`${item.href}/`)) && item.href.length > best.length) best = item.href;
  }
  return best;
}
