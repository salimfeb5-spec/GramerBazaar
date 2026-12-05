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
const tierLabel: Record<string, string> = { EXPRESS: "🚀 Express", STANDARD: "📦 Standard", ECONOMY: "🌍 Economy" };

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
        sellingPriceUsd: true, exchangeRateUsed: true, videoUrl: true, bdShippingAvailable: true, cjProductCostBdt: true,
        product: { select: {
          id: true, name: true, slug: true, price: true, image: true, status: true, sku: true, video: true, _count: { select: { productVariants: true } },
          shippingOptions: { select: { tier: true, methodName: true, costUsd: true, costBdt: true, deliveryDaysMin: true, deliveryDaysMax: true, processingDaysMin: true, processingDaysMax: true, isDefault: true }, orderBy: { tier: "asc" } }
        } }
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
      <thead><tr><th>{t("Image")}</th><th>{t("Product")}</th><th>{t("Source")}</th><th>{t("CJ product ID")}</th><th>{t("Status")}</th><th>{t("Variants")}</th><th>{t("Stock")}</th><th>{t("Supplier cost (USD / BDT)")}</th><th>{t("Selling price")}</th><th>{t("Shipping Cost (BDT)")}</th><th>{t("Delivery Time")}</th><th>{t("Shipping Method")}</th><th>{t("Video Available")}</th><th>{t("Margin")}</th><th>{t("Sync")}</th></tr></thead>
      <tbody>{links.map((link) => {
        const rate = Number(link.exchangeRateUsed ?? 0);
        const price = Number(link.product.price);
        const priceUsd = link.sellingPriceUsd === null ? (rate > 0 ? price / rate : null) : Number(link.sellingPriceUsd);
        const marginUsd = priceUsd === null ? null : priceUsd - Number(link.cjProductCost);
        const options = link.product.shippingOptions;
        const hasVideo = Boolean(link.product.video || link.videoUrl);
        return <tr key={link.id}>
          <td><img src={link.product.image} alt="" width={56} height={56} style={{ objectFit: "cover", borderRadius: 6 }} /></td>
          <td style={{ minWidth: 200 }}><Link href={`/products/${link.product.slug}`}>{link.product.name}</Link><br /><small>{t("SKU")}{" "}{link.product.sku}</small></td>
          <td><span className="mk-pill">{t("CJ Dropshipping")}</span><br /><small>{link.warehouseCountry}{" "}{t("warehouse")}</small></td>
          <td><code style={{ fontSize: 11 }}>{link.cjPid}</code></td>
          <td>{t.status(link.product.status)}</td>
          <td>{t.num(link.product._count.productVariants || 1)}</td>
          <td>{t.num(link.usStockTotal)}</td>
          <td>{money(link.cjProductCost)}<br /><small>{link.cjProductCostBdt !== null ? t.money(Number(link.cjProductCostBdt)) : rate > 0 ? t.money(Math.ceil(Number(link.cjProductCost) * rate)) : "—"}</small></td>
          <td style={{ minWidth: 190 }}><CjPriceEditor key={`${link.product.id}-${price}`} productId={link.product.id} price={price} locked={link.priceLocked} /><small>{priceUsd === null ? "" : `${money(priceUsd)} · `}{rate > 0 ? `৳${rate}/$ · ` : ""}{link.priceLocked ? t("custom") : `markup ${Number(link.markupPercentUsed)}%`}</small></td>
          <td style={{ minWidth: 150 }}>{options.length ? options.map((option) => <div key={option.tier}>{tierLabel[option.tier]}: <strong>{t.money(Number(option.costBdt))}</strong> <small>({money(option.costUsd)}){option.isDefault ? ` · ${t("default")}` : ""}</small></div>) : <span className="form-error">{t("No Bangladesh delivery")}</span>}</td>
          <td style={{ minWidth: 130 }}>{options.length ? options.map((option) => <div key={option.tier}>{`${option.deliveryDaysMin ?? "?"}–${option.deliveryDaysMax ?? "?"}`}{" "}{t("days")}{option.processingDaysMax ? <small>{` + ${option.processingDaysMin ?? 0}–${option.processingDaysMax} ${t("processing")}`}</small> : null}</div>) : link.deliveryDaysMax ? `${link.deliveryDaysMin ?? "?"}–${link.deliveryDaysMax} ${t("days")}` : "—"}</td>
          <td style={{ minWidth: 150 }}>{options.length ? options.map((option) => <div key={option.tier}><small>{option.methodName}</small></div>) : <small>{link.logisticName ?? "—"}</small>}</td>
          <td>{hasVideo ? t("Yes") : t("No")}</td>
          <td>{marginUsd === null || priceUsd === null ? "—" : <>{money(marginUsd)} ({t.num(priceUsd > 0 ? Math.round((marginUsd / priceUsd) * 100) : 0)}%)</>}</td>
          <td style={{ minWidth: 160 }}><strong>{link.syncStatus}</strong><br /><small>{fmt(t, link.lastSyncedAt)}</small>{link.lastSyncError ? <><br /><small className="form-error">{link.lastSyncError}</small></> : null}</td>
        </tr>;
      })}</tbody>
    </table></div>}
  </main>;
}
