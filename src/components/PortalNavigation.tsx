import Link from "next/link";
import { auth } from "@/lib/auth";
import { isOwnerRole } from "@/lib/admin-roles";
import { adminNavFor } from "@/lib/admin-nav";
import { AdminNavMenu } from "@/components/AdminNavMenu";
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


export async function PortalNavigation({ type }: { type: "vendor" | "admin" }) {
  // An admin can hide Earnings (and with it payouts, Stripe and PayPal settings) for a vendor.
  const t = await getT();
  const hideEarnings = type === "vendor" && await earningsHiddenForCurrentUser();
  // Admin / Sub-Admin: grouped section menus (src/lib/admin-nav.ts). Sub-Admins don't see owner-only pages.
  if (type === "admin") return <AdminNavMenu groups={adminNavFor(isOwnerRole((await auth())?.user?.role))} />;
  const routes = vendorRoutes.filter(([href]) => !(hideEarnings && href === "/vendor/earnings"));
  return <nav aria-label={t("Vendor dashboard")} style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "16px 0 24px" }}>
    {routes.map(([href, label]) => <Link className="button-outline" href={href} key={href}>{t(label)}</Link>)}
  </nav>;
}
