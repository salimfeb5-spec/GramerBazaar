import Link from "next/link";
import { auth } from "@/lib/auth";
import { isOwnerRole, OWNER_ONLY_ADMIN_ROUTES } from "@/lib/admin-roles";
import { earningsHiddenForCurrentUser } from "@/lib/earnings-visibility";
import { getT } from "@/lib/i18n/server";

const vendorRoutes = [
  ["/vendor", "Overview"],
  ["/vendor/products/new", "Add product"],
  ["/vendor/products", "Products"],
  ["/vendor/orders", "Orders"],
  ["/vendor/returns", "Returns"],
  ["/vendor/notifications", "Notifications"],
  ["/account/security", "Security"],
  ["/vendor/profile", "Profile"],
  ["/vendor/earnings", "Earnings"],
  ["/vendor/analytics", "Analytics"],
  ["/vendor/shipping", "Shipping center"]
];

const adminRoutes = [
  ["/admin", "Overview"],
  ["/admin/users", "Users"],
  ["/admin/vendors", "Vendors"],
  ["/admin/affiliates", "Affiliates"],
  ["/admin/affiliate-payouts", "Affiliate payouts"],
  ["/admin/orders", "Orders"],
  ["/admin/payouts", "Payout management"],
  ["/admin/returns", "Returns & disputes"],
  ["/admin/payment-disputes", "Payment disputes"],
  ["/admin/payments-health", "Payments health"],
  ["/admin/security-audit", "Security audit"],
  ["/account/security", "My security"],
  ["/admin/catalog", "Products"],
  ["/admin/products", "Product approvals"],
  ["/admin/shipping-readiness", "Shipping readiness"],
  ["/admin/reviews", "Review approvals"],
  ["/admin/marketing", "Marketing"],
  ["/admin/marketing/google-merchant", "Google Merchant"],
  ["/admin/cj", "CJ Shipping"],
  ["/admin/dropbazar", "DropBazar BD"],
  ["/admin/social", "Social media"],
  ["/admin/commissions", "Marketplace settings"],
  ["/admin/analytics", "Analytics"],
  ["/admin/homepage", "Homepage"],
  ["/admin/support", "Support Center"],
  ["/admin/ai", "AI assistant"]
];

// Sub-Admins see every admin page except the owner-only ones (src/lib/admin-roles.ts).
const ownerOnlyRoutes: ReadonlySet<string> = new Set(OWNER_ONLY_ADMIN_ROUTES);

export async function PortalNavigation({ type }: { type: "vendor" | "admin" }) {
  // An admin can hide Earnings (and with it payouts, Stripe and PayPal settings) for a vendor.
  const t = await getT();
  const hideEarnings = type === "vendor" && await earningsHiddenForCurrentUser();
  const owner = type === "admin" && isOwnerRole((await auth())?.user?.role);
  const routes = type === "vendor" ? vendorRoutes.filter(([href]) => !(hideEarnings && href === "/vendor/earnings")) : adminRoutes.filter(([href]) => owner || !ownerOnlyRoutes.has(href));
  return <nav aria-label={type === "vendor" ? t("Vendor dashboard") : t("Admin dashboard")} style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "16px 0 24px" }}>
    {routes.map(([href, label]) => <Link className="button-outline" href={href} key={href}>{t(label)}</Link>)}
  </nav>;
}
