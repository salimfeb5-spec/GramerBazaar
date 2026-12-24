import Link from "next/link";
import { notFound } from "next/navigation";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { isOwnerRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { storeStats } from "@/lib/admin-stores";
import { formatCurrency } from "@/lib/currency";
import { getT } from "@/lib/i18n/server";
import { StoreDetailsForm } from "./StoreDetailsForm";

export const dynamic = "force-dynamic";

/** Admin → Stores → Manage store. Admin tools only: never signs in as the vendor. */
export default async function AdminManageStorePage({ params }: { params: Promise<{ vendorId: string }> }) {
  const [t, session, { vendorId }] = await Promise.all([getT(), requireAdmin(), params]);
  const master = isOwnerRole(session.user.role);
  const store = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { id: true, name: true, slug: true, description: true, isApproved: true, isMarketplaceOwned: true, addressLine: true, addressLine2: true, city: true, district: true, state: true, postalCode: true, user: { select: { name: true, email: true } } } });
  if (!store) notFound();
  const [stats, recentProducts, storeAudits, productAudits] = await Promise.all([
    storeStats(prisma, [store.id]),
    prisma.product.findMany({ where: { vendorId: store.id, deletedAt: null }, select: { id: true, name: true, price: true, stock: true, status: true, approvalStatus: true }, orderBy: { updatedAt: "desc" }, take: 10 }),
    prisma.adminAccountAudit.findMany({ where: { targetId: store.id, targetRole: "STORE" }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.productModerationAudit.findMany({ where: { vendorId: store.id }, orderBy: { createdAt: "desc" }, take: 20 })
  ]);
  const actorIds = [...new Set(storeAudits.map((entry) => entry.actorId))];
  const actors = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } }) : [];
  const actorName = (id: string) => { const actor = actors.find((entry) => entry.id === id); return actor?.name ?? actor?.email ?? id; };
  const entry = stats.get(store.id)!;
  const audit = [
    ...storeAudits.map((row) => ({ id: row.id, at: row.createdAt, who: actorName(row.actorId), what: `${t("Store details changed")}: ${Object.keys(((row.detail ?? {}) as { after?: Record<string, unknown> }).after ?? {}).join(", ")}` })),
    ...productAudits.map((row) => ({ id: row.id, at: row.createdAt, who: row.adminName, what: `${row.action} · ${row.productName}${row.fromStatus || row.toStatus ? ` (${row.fromStatus ?? "–"} → ${row.toStatus ?? "–"})` : ""}` }))
  ].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 25);

  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace")} · {t("Stores")}</span>
    <h1>{store.name}</h1>
    <PortalNavigation type="admin" />
    <p><Link href="/admin/stores">{t("← All stores")}</Link> · <Link href={`/vendors/${store.slug}`}>{t("View public store")}</Link> · {t("Owner")}: {store.user?.name ?? store.user?.email}</p>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginTop: 12 }}>
      <div className="dbz-card"><small>{t("Live / all products")}</small><strong style={{ display: "block", fontSize: 22 }}>{t.num(entry.liveProducts)} / {t.num(entry.products)}</strong></div>
      <div className="dbz-card"><small>{t("Pending approval")}</small><strong style={{ display: "block", fontSize: 22 }}>{t.num(entry.pendingProducts)}</strong></div>
      <div className="dbz-card"><small>{t("Paid orders")}</small><strong style={{ display: "block", fontSize: 22 }}>{t.num(entry.orders)}</strong></div>
      <div className="dbz-card"><small>{t("Sales")}</small><strong style={{ display: "block", fontSize: 22 }}>{formatCurrency(entry.revenue)}</strong></div>
      <div className="dbz-card"><small>{t("Open shipments")}</small><strong style={{ display: "block", fontSize: 22 }}>{t.num(entry.openShipments)}</strong></div>
    </div>
    <section className="dbz-card" style={{ marginTop: 16 }}>
      <h2>{t("Manage")}</h2>
      <p style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Link className="button-primary" href={`/admin/catalog/new?store=${store.id}`}>{t("+ Add Product to this store")}</Link>
        <Link className="button-outline" href={`/admin/catalog?store=${store.id}`}>{t("Products, prices & stock")}</Link>
        <Link className="button-outline" href={`/admin/orders?store=${store.id}`}>{t("Orders & shipping")}</Link>
      </p>
      <p><small>{master ? t("Move products between stores from Products → Edit → Store.") : t("Moving products between stores is Master Admin only.")}</small></p>
    </section>
    <section className="dbz-card" style={{ marginTop: 16 }}>
      <h2>{t("Store details")}</h2>
      {master
        ? <StoreDetailsForm vendorId={store.id} initial={{ name: store.name, description: store.description ?? "", addressLine: store.addressLine ?? "", addressLine2: store.addressLine2 ?? "", city: store.city ?? "", district: store.district ?? "", state: store.state ?? "", postalCode: store.postalCode ?? "" }} />
        : <dl><dt>{t("Description")}</dt><dd>{store.description || "—"}</dd><dt>{t("Address")}</dt><dd>{[store.addressLine, store.addressLine2, store.city, store.district, store.postalCode].filter(Boolean).join(", ") || "—"}</dd></dl>}
      {!master && <p><small>{t("Only the Master Admin can edit store details.")}</small></p>}
    </section>
    <section className="dbz-card" style={{ marginTop: 16 }}>
      <h2>{t("Recently updated products")}</h2>
      <div style={{ overflowX: "auto" }}><table className="data-table">
        <thead><tr><th>{t("Product")}</th><th>{t("Price")}</th><th>{t("Stock")}</th><th>{t("Status")}</th></tr></thead>
        <tbody>{recentProducts.map((product) => <tr key={product.id}><td>{product.name}</td><td>{formatCurrency(Number(product.price))}</td><td>{t.num(product.stock)}</td><td>{product.status} · {product.approvalStatus}</td></tr>)}
          {!recentProducts.length && <tr><td colSpan={4}>{t("No products yet.")}</td></tr>}</tbody>
      </table></div>
    </section>
    <section className="dbz-card" style={{ marginTop: 16 }}>
      <h2>{t("Audit log")}</h2>
      {audit.length ? <ul>{audit.map((row) => <li key={row.id}><small>{row.at.toISOString().slice(0, 16).replace("T", " ")}</small> · {row.who} · {row.what}</li>)}</ul> : <p>{t("No admin changes recorded for this store yet.")}</p>}
    </section>
  </main>;
}
