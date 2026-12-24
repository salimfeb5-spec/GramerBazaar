import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { storeStats } from "@/lib/admin-stores";
import { formatCurrency } from "@/lib/currency";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/** Admin → Marketplace → Stores: every store with its performance numbers. */
export default async function AdminStoresPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [t, , params] = await Promise.all([getT(), requireAdmin(), searchParams]);
  const q = String(params.q ?? "").trim().slice(0, 80);
  const stores = await prisma.vendor.findMany({
    where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { slug: { contains: q, mode: "insensitive" } }, { user: { email: { contains: q, mode: "insensitive" } } }] } : undefined,
    select: { id: true, name: true, slug: true, isApproved: true, isMarketplaceOwned: true, city: true, district: true, createdAt: true, user: { select: { email: true } } },
    orderBy: [{ isMarketplaceOwned: "desc" }, { name: "asc" }],
    take: 300
  });
  const stats = await storeStats(prisma, stores.map((store) => store.id));
  const totals = [...stats.values()].reduce((sum, entry) => ({ products: sum.products + entry.liveProducts, orders: sum.orders + entry.orders, revenue: sum.revenue + entry.revenue }), { products: 0, orders: 0, revenue: 0 });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace")}</span>
    <h1>{t("Stores")}</h1>
    <PortalNavigation type="admin" />
    <div className="admin-stat-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12, marginTop: 16 }}>
      <div className="dbz-card"><small>{t("Stores")}</small><strong style={{ display: "block", fontSize: 24 }}>{t.num(stores.length)}</strong></div>
      <div className="dbz-card"><small>{t("Live products")}</small><strong style={{ display: "block", fontSize: 24 }}>{t.num(totals.products)}</strong></div>
      <div className="dbz-card"><small>{t("Paid orders")}</small><strong style={{ display: "block", fontSize: 24 }}>{t.num(totals.orders)}</strong></div>
      <div className="dbz-card"><small>{t("Sales")}</small><strong style={{ display: "block", fontSize: 24 }}>{formatCurrency(totals.revenue)}</strong></div>
    </div>
    <form className="dbz-toolbar" method="get" action="/admin/stores" style={{ marginTop: 16 }}>
      <label className="dbz-field">{t("Search")}<input className="dbz-input" name="q" defaultValue={q} placeholder={t("Store name or owner email")} maxLength={80} /></label>
      <button className="button-primary" type="submit">{t("Search")}</button>
      <Link className="button-outline" href="/admin/catalog/new">{t("+ Add Product")}</Link>
    </form>
    <div className="table-scroll" style={{ marginTop: 16, overflowX: "auto" }}>
      <table className="data-table">
        <thead><tr><th>{t("Store")}</th><th>{t("Status")}</th><th>{t("Live / all products")}</th><th>{t("Pending approval")}</th><th>{t("Paid orders")}</th><th>{t("Units sold")}</th><th>{t("Sales")}</th><th>{t("Open shipments")}</th><th></th></tr></thead>
        <tbody>
          {stores.map((store) => {
            const entry = stats.get(store.id)!;
            return <tr key={store.id}>
              <td><strong>{store.name}</strong><br /><small>{[store.city, store.district].filter(Boolean).join(", ") || store.user?.email}</small></td>
              <td>{store.isMarketplaceOwned ? t("GramerBazaar store") : store.isApproved ? t("Approved") : t("Not approved")}</td>
              <td>{t.num(entry.liveProducts)} / {t.num(entry.products)}</td>
              <td>{t.num(entry.pendingProducts)}</td>
              <td>{t.num(entry.orders)}</td>
              <td>{t.num(entry.unitsSold)}</td>
              <td>{formatCurrency(entry.revenue)}</td>
              <td>{t.num(entry.openShipments)}</td>
              <td><Link className="button-outline" href={`/admin/stores/${store.id}`}>{t("Manage store")}</Link></td>
            </tr>;
          })}
          {!stores.length && <tr><td colSpan={9}>{t("No stores found.")}</td></tr>}
        </tbody>
      </table>
    </div>
  </main>;
}
