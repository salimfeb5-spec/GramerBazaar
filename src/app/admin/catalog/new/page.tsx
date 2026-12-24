import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { VendorProductForm } from "@/components/VendorProductForm";
import { requireAdmin } from "@/lib/portal-access";
import { isOwnerRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { getCommissionRate } from "@/lib/commission";
import { listSubcategories } from "@/lib/subcategories";
import { getT } from "@/lib/i18n/server";
import { vendorShippingAddressMissingFields } from "@/lib/vendor-shipping-address";

export const dynamic = "force-dynamic";

/** Admin → Products → Add Product: list a product in any existing store (Master Admin and Sub-Admins). */
export default async function AdminNewProductPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  const [t, session, params] = await Promise.all([getT(), requireAdmin(), searchParams]);
  const publishNow = isOwnerRole(session.user.role);
  const [categories, commissionRate, storeRows, subcategories] = await Promise.all([
    prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    getCommissionRate(),
    prisma.vendor.findMany({ where: { isApproved: true }, select: { id: true, name: true, addressLine: true, city: true, state: true, postalCode: true, countryCode: true }, orderBy: { name: "asc" } }),
    listSubcategories(prisma)
  ]);
  // Each store's missing ship-from fields, so the form can warn before saving (paid-shipping products need them).
  const stores = storeRows.map((store) => ({ id: store.id, name: store.name, addressMissing: vendorShippingAddressMissingFields(store) }));
  const defaultStoreId = stores.some((store) => store.id === params.store) ? params.store : undefined;
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Products & Fulfillment")}</span>
    <h1>{t("Add Product")}</h1>
    <PortalNavigation type="admin" />
    <p className="subpage-lead">{publishNow ? t("Choose the store and fill in the product. As Master Admin the product goes live as soon as you save it.") : t("Choose the store and fill in the product. It is saved as Pending Approval and goes live once approved.")}</p>
    <p><Link href="/admin/catalog">{t("← Admin → Products")}</Link> · <Link href="/admin/stores">{t("Stores")}</Link></p>
    <VendorProductForm categories={categories} commissionRate={commissionRate} admin={{ stores, defaultStoreId, subcategories, publishNow }} />
  </main>;
}
