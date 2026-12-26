import Link from "next/link";
import { AlertTriangle, History, ListChecks, PackageCheck, PlugZap, ShoppingBag, Truck } from "lucide-react";
import { requireAdmin } from "@/lib/portal-access";
import { isOwnerRole } from "@/lib/admin-roles";
import { PortalNavigation } from "@/components/PortalNavigation";
import { Alert, RaCatalogBrowser, RaFieldReportView, RaHealthActions, RaPriceEditor, RaSettingsForm, type RaFieldReport } from "@/components/ResellapiAdmin";
import { prisma } from "@/lib/prisma";
import { raConfigured, raDisabledByEnv } from "@/lib/resellapi/client";
import { raGross, raMinimumPrice } from "@/lib/resellapi/pricing";
import { raSettings } from "@/lib/resellapi/runtime";
import { getT } from "@/lib/i18n/server";
import { supplierGrossDifference } from "@/lib/supplier-payout";
import "../dropshipping-bd/dropshipping-bd.css";

export const dynamic = "force-dynamic";

const when = (value: Date | null | undefined) => value ? value.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" }) : "—";
const ordersSince = () => new Date(Date.now() - 60 * 86_400_000);
const TONE: Record<string, "ok" | "warn" | "bad" | ""> = { OK: "ok", OUT_OF_STOCK: "warn", UNAVAILABLE: "bad", NOT_FOUND: "bad", PRICE_BELOW_COST: "bad" };

export default async function ResellapiAdminPage() {
  const t = await getT();
  const session = await requireAdmin();
  const master = isOwnerRole(session.user.role);
  let data;
  try {
    const [settings, catalogCount, imported, live, links, orders, events] = await Promise.all([
      raSettings(prisma),
      prisma.resellapiCatalogItem.count(),
      prisma.resellapiProductLink.count(),
      prisma.product.count({ where: { resellapiLink: { isNot: null }, status: "ACTIVE", isActive: true, isApproved: true } }),
      prisma.resellapiProductLink.findMany({
        orderBy: { createdAt: "desc" }, take: 200,
        select: { slug: true, source: true, sourceProductId: true, costPrice: true, suggestedPrice: true, priceLocked: true, syncStatus: true, lastSyncedAt: true, product: { select: { id: true, name: true, price: true, stock: true, status: true, approvalStatus: true, vendor: { select: { name: true } } } } }
      }),
      // Recent orders with ResellAPI products. No order API: each is fulfilled by hand with the supplier source.
      prisma.order.findMany({
        where: { items: { some: { OR: [{ supplierSource: "RESELLAPI" }, { product: { resellapiLink: { isNot: null } } }] } }, createdAt: { gte: ordersSince() } },
        orderBy: { createdAt: "desc" }, take: 50,
        select: { id: true, orderNumber: true, total: true, status: true, paymentMethod: true, paymentStatus: true, createdAt: true, city: true, district: true, items: { select: { quantity: true, unitPrice: true, supplierUnitCost: true, supplierSource: true, product: { select: { name: true, resellapiLink: { select: { slug: true, source: true, sourceProductId: true } } } } } } }
      }),
      prisma.resellapiEvent.findMany({ orderBy: { createdAt: "desc" }, take: 40, select: { id: true, type: true, ok: true, message: true, actorName: true, createdAt: true } })
    ]);
    data = { settings, catalogCount, imported, live, links, orders, events };
  } catch {
    return <main className="subpage"><h1>{t("ResellAPI")}</h1><p className="form-error" role="alert">{t("The ResellAPI database tables are not available yet (migration not applied).")}</p></main>;
  }
  const { settings, catalogCount, imported, live, links, orders, events } = data;
  const configured = raConfigured();
  const envOff = raDisabledByEnv();
  const running = configured && !envOff && settings.enabled;
  const attention = links.filter((link) => link.syncStatus !== "OK").length;
  const pendingOrders = orders.filter((order) => !["CANCELLED", "REFUNDED", "DELIVERED", "COMPLETED"].includes(order.status)).length;
  const sources = Array.isArray(settings.sources) ? settings.sources as Array<{ name: string; slug: string; productCount: number | null; active: boolean | null }> : [];

  const stats = [
    { label: t("Catalog products"), value: catalogCount, sub: settings.catalogTotal ? `${t("of")} ${settings.catalogTotal}` : undefined, icon: <ShoppingBag size={20} aria-hidden />, tone: "" },
    { label: t("Imported products"), value: imported, sub: `${live} ${t("live")}`, icon: <PackageCheck size={20} aria-hidden />, tone: "ok" },
    { label: t("Orders to fulfill by hand"), value: pendingOrders, icon: <Truck size={20} aria-hidden />, tone: pendingOrders ? "warn" : "" },
    { label: t("Need attention"), value: attention, icon: <AlertTriangle size={20} aria-hidden />, tone: attention ? "bad" : "" }
  ];

  return <main className="subpage">
    <PortalNavigation type="admin" />
    <div className="dsb">
      <header className="dsb-hero">
        <div>
          <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin · Products & Fulfillment")}</span>
          <h1>{t("ResellAPI")}</h1>
          <p>{t("Bangladeshi dropshipping product data from ResellAPI.com: browse, search and import products into a GramerBazaar-owned store. Separate from the other supplier integrations. Orders are fulfilled by hand. Customers never see the supplier.")}</p>
        </div>
        <span className={`dsb-badge ${running ? "ok" : "bad"}`} style={{ fontSize: 13, padding: "6px 12px" }}>{running ? t("Running") : envOff ? t("Off (environment)") : !configured ? t("API key missing") : t("Paused")}</span>
      </header>

      <section className="dsb-stats" aria-label={t("Summary")}>
        {stats.map((stat) => <div key={stat.label} className="dsb-stat">
          <div className={`dsb-stat-icon ${stat.tone}`}>{stat.icon}</div>
          <div><span>{stat.label}</span><strong>{stat.value}</strong>{stat.sub ? <span>{stat.sub}</span> : null}</div>
        </div>)}
      </section>

      {settings.subscriptionActive === false ? <Alert tone="bad">{t("The ResellAPI subscription is not active, so the API hides products. The sync is paused and nothing is changed until the plan is renewed.")}</Alert> : null}
      {master && settings.lastError ? <Alert tone="bad"><strong>{t("Latest error")}:</strong> {settings.lastError}</Alert> : null}

      <div className="dsb-grid-2">
        <section className="dsb-card" aria-labelledby="ra-health">
          <div className="dsb-card-head"><div><h2 id="ra-health"><PlugZap size={18} aria-hidden />{t("API connection status")}</h2><p>{t("The API key is read on the server only and is never shown here.")}</p></div></div>
          <ul className="dsb-checks">
            <li><span>RESELLAPI_API_KEY</span><span className={`dsb-badge ${configured ? "ok" : "bad"}`}>{configured ? t("Set") : t("Missing")}</span></li>
            <li><span>{t("Integration")}</span><span className={`dsb-badge ${running ? "ok" : "bad"}`}>{envOff ? t("Off (environment)") : settings.enabled ? t("On") : t("Off")}</span></li>
            <li><span>{t("Subscription")}</span><strong>{settings.subscriptionActive === null ? "—" : settings.subscriptionActive ? `${t("Active")}${settings.subscriptionPlan ? ` · ${settings.subscriptionPlan}` : ""}` : t("Not active")}{settings.subscriptionExpiresAt ? ` · ${t("until")} ${when(settings.subscriptionExpiresAt)}` : ""}</strong></li>
            <li><span>{t("Last successful connection test")}</span><strong>{when(settings.lastConnectionOkAt)}</strong></li>
            {master && settings.lastConnectionError ? <li><span>{t("Last connection error")}</span><small>{settings.lastConnectionError}</small></li> : null}
          </ul>
          <h3 style={{ fontSize: 15, margin: "0 0 8px" }}>{t("Sync status")}</h3>
          <ul className="dsb-checks">
            <li><span>{t("Price & stock changes")}</span><strong>{when(settings.lastChangesSyncAt)}</strong></li>
            <li><span>{t("Imported product details")}</span><strong>{when(settings.lastDetailSyncAt)}</strong></li>
            <li><span>{t("Catalog copy")}</span><strong>{settings.catalogPassStartedAt ? `${t("in progress, page")} ${settings.catalogNextPage}` : when(settings.lastCatalogSyncAt)}</strong></li>
          </ul>
          <RaHealthActions master={master} />
        </section>

        <section className="dsb-card" aria-labelledby="ra-fields">
          <div className="dsb-card-head"><div><h2 id="ra-fields"><ListChecks size={18} aria-hidden />{t("Field permissions")}</h2><p>{t("Only fields the API actually returns are used. Missing fields are listed here, never guessed.")}</p></div></div>
          <RaFieldReportView report={(settings.fieldReport ?? null) as RaFieldReport} />
          {sources.length ? <><h3 style={{ fontSize: 15, margin: "12px 0 8px" }}>{t("Supplier sources")}</h3>
            <ul className="dsb-checks">{sources.map((source) => <li key={source.slug}><span>{source.name}</span><strong>{source.productCount ?? "—"}{source.active === false ? ` · ${t("not in plan")}` : ""}</strong></li>)}</ul></> : null}
        </section>
      </div>

      {master ? <section className="dsb-card" aria-labelledby="ra-settings">
        <div className="dsb-card-head"><div><h2 id="ra-settings">{t("Settings")}</h2><p>{t("Pricing, stock and the default store.")}</p></div></div>
        <RaSettingsForm initial={{ enabled: settings.enabled, markupPercent: settings.markupPercent, inStockQuantity: settings.inStockQuantity, defaultVendorId: settings.defaultVendorId ?? null }} />
      </section> : null}

      <section className="dsb-card" aria-labelledby="ra-catalog">
        <div className="dsb-card-head">
          <div><h2 id="ra-catalog"><ShoppingBag size={18} aria-hidden />{t("Browse ResellAPI products")}</h2>
            <p>{t("Search by name, filter by category and supplier source, compare the supplier price with the suggested price, then import into a store. The selling price must be above the supplier price.")}</p></div>
          <span className="dsb-badge ok">{imported} {t("imported")}</span>
        </div>
        <RaCatalogBrowser defaultStoreId={settings.defaultVendorId ?? ""} master={master} />
      </section>

      <section className="dsb-card" aria-labelledby="ra-imported">
        <div className="dsb-card-head">
          <div><h2 id="ra-imported"><PackageCheck size={18} aria-hidden />{t("Imported products")}</h2>
            <p>{t("A price you set is kept by the sync. Supplier price and stock update hourly from the change feed; products ResellAPI stops are hidden (never deleted) and come back when available.")}</p></div>
          <span className="dsb-badge ok">{links.length}</span>
        </div>
        {links.length === 0 ? <p className="dsb-empty">{t("No imported products yet.")}</p> : <div className="dsb-table-wrap">
          <table className="dsb-table">
            <thead><tr><th>{t("Product")}</th><th>{t("Sold by")}</th><th>{t("Supplier price")}</th><th>{t("Selling price")}</th><th>{t("Gross difference")}</th><th>{t("Stock")}</th><th>{t("Sync")}</th><th /></tr></thead>
            <tbody>{links.map((link) => {
              const price = Number(link.product.price);
              const gross = raGross(price, link.costPrice);
              return <tr key={link.slug}>
                <td><strong>{link.product.name}</strong><br /><small>{link.source ?? "—"}{link.sourceProductId ? ` #${link.sourceProductId}` : ""} · {link.slug} · {link.product.status}{link.product.approvalStatus === "PENDING" ? ` · ${t("waiting for approval")}` : ""}</small></td>
                <td>{link.product.vendor?.name ?? "—"}</td>
                <td>৳{link.costPrice}{link.suggestedPrice ? <><br /><small>{t("Suggested")} ৳{link.suggestedPrice}</small></> : null}</td>
                <td>{master ? <RaPriceEditor productId={link.product.id} price={price} minimum={raMinimumPrice(link.costPrice)} locked={link.priceLocked} /> : <>৳{price}</>}</td>
                <td>৳{gross.difference}<br /><small>{gross.margin}% · {t("before delivery & fees")}</small></td>
                <td>{link.product.stock}</td>
                <td><span className={`dsb-badge ${TONE[link.syncStatus] ?? ""}`}>{link.syncStatus.replace(/_/g, " ")}</span><br /><small>{when(link.lastSyncedAt)}</small></td>
                <td><a className="dsb-btn sm" href={`/products/${link.product.id}`} target="_blank" rel="noreferrer">{t("View")}</a></td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
      </section>

      <section className="dsb-card" aria-labelledby="ra-orders">
        <div className="dsb-card-head"><div><h2 id="ra-orders"><Truck size={18} aria-hidden />{t("Orders")}</h2><p>{t("ResellAPI provides product data only (no order API). Orders are never sent automatically: place each one with the supplier source shown below.")}</p></div></div>
        {orders.length === 0 ? <p className="dsb-empty">{t("No orders with ResellAPI products yet.")}</p> : <div className="dsb-table-wrap">
          <table className="dsb-table">
            <thead><tr><th>{t("Order")}</th><th>{t("Placed")}</th><th>{t("Total")}</th><th>{t("Supplier gross difference")}</th><th>{t("Fulfillment")}</th>{master ? <th>{t("Supplier source & product")}</th> : null}</tr></thead>
            <tbody>{orders.map((order) => {
              const gross = supplierGrossDifference(order.items);
              const supplierItems = order.items.filter((item) => item.supplierSource === "RESELLAPI" || item.product.resellapiLink);
              return <tr key={order.id}>
                <td><Link href="/admin/orders"><strong>{order.orderNumber}</strong></Link><br /><small>{order.paymentMethod} · {order.paymentStatus} · {order.status}</small></td>
                <td>{when(order.createdAt)}<br /><small>{[order.city, order.district].filter(Boolean).join(", ")}</small></td>
                <td>৳{Number(order.total).toLocaleString("en-US")}</td>
                <td>{gross.supplierCost ? <>৳{gross.grossDifference.toLocaleString("en-US")}<br /><small>{t("Supplier cost")} ৳{gross.supplierCost.toLocaleString("en-US")} · {t("before delivery & fees")}</small></> : <small>—</small>}</td>
                <td><span className="dsb-badge warn">{t("Manual Supplier Fulfillment Required")}</span></td>
                {master ? <td><small>{supplierItems.map((item, index) => <span key={index} style={{ display: "block" }}>{item.quantity} × {item.product.name} — {item.product.resellapiLink?.source ?? "ResellAPI"}{item.product.resellapiLink?.sourceProductId ? ` #${item.product.resellapiLink.sourceProductId}` : ""} · {item.product.resellapiLink?.slug ?? "—"}</span>)}</small></td> : null}
              </tr>;
            })}</tbody>
          </table>
        </div>}
      </section>

      <section className="dsb-card" aria-labelledby="ra-history">
        <div className="dsb-card-head"><div><h2 id="ra-history"><History size={18} aria-hidden />{t("Import history & activity")}</h2><p>{t("Imports, price changes, settings, connection tests and syncs (latest 40).")}</p></div></div>
        {events.length === 0 ? <p className="dsb-empty">{t("Nothing yet.")}</p> : <div className="dsb-table-wrap">
          <table className="dsb-table">
            <thead><tr><th>{t("When")}</th><th>{t("Type")}</th><th>{t("By")}</th><th>{t("Details")}</th></tr></thead>
            <tbody>{events.map((entry) => <tr key={entry.id}>
              <td>{when(entry.createdAt)}</td>
              <td><span className={`dsb-badge ${entry.ok ? "ok" : "bad"}`}>{entry.type}</span></td>
              <td>{entry.actorName ?? t("Scheduled sync")}</td>
              <td style={{ maxWidth: 520 }}><small>{entry.message}</small></td>
            </tr>)}</tbody>
          </table>
        </div>}
      </section>
    </div>
  </main>;
}
