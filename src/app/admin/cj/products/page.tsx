import Link from "next/link";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { CjAdminNav } from "@/components/CjAdminNav";
import { CjPriceEditor, CjSyncControls } from "@/components/CjProductManager";
import { MARKET_LOCALE, MARKET_TIMEZONE, MARKET_TIMEZONE_LABEL } from "@/lib/market";
import { getT } from "@/lib/i18n/server";
import type { Translate } from "@/lib/i18n/translate";

export const dynamic = "force-dynamic";

const fmt = (t: Translate, date: Date | null) => date ? t.date(date, { dateStyle: "medium", timeStyle: "short" }) : t("Never");
const money = (value: unknown) => `$${Number(value).toFixed(2)}`;

export default async function CjProductsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const { status } = await searchParams;
  let links;
  try {
    links = await prisma.cjProductLink.findMany({
      where: status ? { syncStatus: status } : undefined,
      orderBy: { importedAt: "desc" },
      take: 500,
      select: {
        id: true, cjPid: true, source: true, warehouseCountry: true, cjProductCost: true, estShippingCost: true, markupPercentUsed: true, priceLocked: true,
        usStockTotal: true, syncStatus: true, lastSyncedAt: true, lastSyncError: true, deliveryDaysMin: true, deliveryDaysMax: true, logisticName: true,
        product: { select: { id: true, name: true, slug: true, price: true, image: true, status: true, sku: true, _count: { select: { productVariants: true } } } }
      }
    });
  } catch {
    return <main className="subpage"><h1>{t("CJ products")}</h1><p className="form-error" role="alert">{t("The CJ database tables are not available on this environment yet.")}</p></main>;
  }
  return <main className="subpage" style={{ maxWidth: "min(1600px, 100%)" }}>
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin · CJ Integration")}</span>
    <h1>{t("CJ products")}</h1>
    <p className="subpage-lead">{t("Imported products (Product source: CJ Dropshipping). Costs, warehouses and CJ IDs are admin-only.")}</p>
    <CjAdminNav current="/admin/cj/products" />
    <section className="form-card" style={{ width: "100%", margin: "0 0 16px" }}><h2 style={{ marginTop: 0 }}>{t("Manual sync")}</h2><CjSyncControls count={links.length} /></section>
    <p>{t("Filter:")}{" "}{["", "OK", "OUT_OF_STOCK", "ERROR", "REMOVED_ON_CJ"].map((value) => <Link key={value || "all"} href={value ? `/admin/cj/products?status=${value}` : "/admin/cj/products"} style={{ marginRight: 10, fontWeight: (status ?? "") === value ? 700 : 400 }}>{value || t("All")}</Link>)}</p>
    {links.length === 0 ? <p>{t("No CJ products yet.")}{" "}<Link href="/admin/cj/products/import">{t("Find & import products")}</Link>.</p> :
    <div style={{ overflowX: "auto" }}><table className="admin-payments-table">
      <thead><tr><th>{t("Image")}</th><th>{t("Product")}</th><th>{t("Source")}</th><th>{t("CJ product ID")}</th><th>{t("Status")}</th><th>{t("Variants")}</th><th>{t("USA stock")}</th><th>{t("CJ cost")}</th><th>{t("Est. shipping")}</th><th>{t("Selling price")}</th><th>{t("Margin")}</th><th>{t("Delivery")}</th><th>{t("Sync")}</th></tr></thead>
      <tbody>{links.map((link) => {
        const cost = Number(link.cjProductCost) + Number(link.estShippingCost);
        const price = Number(link.product.price);
        return <tr key={link.id}>
          <td><img src={link.product.image} alt="" width={56} height={56} style={{ objectFit: "cover", borderRadius: 6 }} /></td>
          <td style={{ minWidth: 200 }}><Link href={`/products/${link.product.slug}`}>{link.product.name}</Link><br /><small>{t("SKU")}{" "}{link.product.sku}</small></td>
          <td><span className="mk-pill">{t("CJ Dropshipping")}</span><br /><small>{link.warehouseCountry}{" "}{t("warehouse")}</small></td>
          <td><code style={{ fontSize: 11 }}>{link.cjPid}</code></td>
          <td>{t.status(link.product.status)}</td>
          <td>{t.num(link.product._count.productVariants || 1)}</td>
          <td>{t.num(link.usStockTotal)}</td>
          <td>{money(link.cjProductCost)}</td>
          <td>{money(link.estShippingCost)}<br /><small>{link.logisticName ?? ""}</small></td>
          <td style={{ minWidth: 190 }}><CjPriceEditor key={`${link.product.id}-${price}`} productId={link.product.id} price={price} locked={link.priceLocked} /><small>{link.priceLocked ? t("custom") : `markup ${Number(link.markupPercentUsed)}%`}</small></td>
          <td>{money(price - cost)} ({t.num(cost > 0 ? Math.round(((price - cost) / price) * 100) : 0)}%)</td>
          <td>{link.deliveryDaysMax ? `${link.deliveryDaysMin ?? "?"}–${link.deliveryDaysMax} days` : "—"}</td>
          <td style={{ minWidth: 160 }}><strong>{link.syncStatus}</strong><br /><small>{fmt(t, link.lastSyncedAt)}</small>{link.lastSyncError ? <><br /><small className="form-error">{link.lastSyncError}</small></> : null}</td>
        </tr>;
      })}</tbody>
    </table></div>}
  </main>;
}
