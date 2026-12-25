import Link from "next/link";
import { AlertTriangle, CheckCircle2, History, PackageCheck, PlugZap, ShoppingBag, Truck } from "lucide-react";
import { requireAdmin } from "@/lib/portal-access";
import { isOwnerRole } from "@/lib/admin-roles";
import { PortalNavigation } from "@/components/PortalNavigation";
import { Alert, DsbdCatalogBrowser, DsbdHealthActions, DsbdOrderResolve, DsbdOrderSend, DsbdPriceEditor, DsbdSettingsForm } from "@/components/DropshippingBdAdmin";
import { prisma } from "@/lib/prisma";
import { dsbdCredentialStatus, dsbdDisabledByEnv } from "@/lib/dropshipping-bd/client";
import { dsbdMinimumPrice } from "@/lib/dropshipping-bd/pricing";
import { dsbdSettings } from "@/lib/dropshipping-bd/runtime";
import { getT } from "@/lib/i18n/server";
import { supplierGrossDifference } from "@/lib/supplier-payout";
import "./dropshipping-bd.css";

export const dynamic = "force-dynamic";

const when = (value: Date | null | undefined) => value ? value.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" }) : "—";
/** Start of the 60-day order window (outside the component: rendering stays pure). */
const ordersSince = () => new Date(Date.now() - 60 * 86_400_000);

const TONE: Record<string, "ok" | "warn" | "bad" | "info" | ""> = {
  SENDING: "warn", SENT: "info", PENDING_REVIEW: "warn", PACKAGING: "info", SHIPPED: "info", DELIVERED: "ok", CANCELLED: "", RETURNED: "warn", FAILED: "bad", NEEDS_ATTENTION: "bad",
  OK: "ok", OUT_OF_STOCK: "warn", UNAVAILABLE: "bad", NOT_FOUND: "bad", PRICE_BELOW_MINIMUM: "bad"
};

export default async function DropshippingBdAdminPage() {
  const t = await getT();
  const session = await requireAdmin();
  const master = isOwnerRole(session.user.role);
  let data;
  try {
    const [settings, catalogCount, imported, live, links, orders, events, byStatus] = await Promise.all([
      dsbdSettings(prisma),
      prisma.dropshippingBdCatalogItem.count(),
      prisma.dropshippingBdProductLink.count(),
      prisma.product.count({ where: { dropshippingBdLink: { isNot: null }, status: "ACTIVE", isActive: true, isApproved: true } }),
      prisma.dropshippingBdProductLink.findMany({
        orderBy: { createdAt: "desc" }, take: 200,
        select: { productCode: true, costPrice: true, suggestedPrice: true, priceLocked: true, syncStatus: true, lastSyncedAt: true, product: { select: { id: true, name: true, price: true, stock: true, status: true, approvalStatus: true, vendor: { select: { name: true } } } } }
      }),
      // Recent orders that contain Dropshipping.com.bd products, with their supplier order (if any).
      prisma.order.findMany({
        where: { items: { some: { product: { dropshippingBdLink: { isNot: null } } } }, createdAt: { gte: ordersSince() } },
        orderBy: { createdAt: "desc" }, take: 50,
        select: { id: true, orderNumber: true, total: true, status: true, paymentMethod: true, paymentStatus: true, createdAt: true, city: true, district: true, dropshippingBdOrder: true, items: { select: { unitPrice: true, quantity: true, supplierUnitCost: true, product: { select: { dropshippingBdLink: { select: { id: true } } } } } } }
      }),
      prisma.dropshippingBdEvent.findMany({ orderBy: { createdAt: "desc" }, take: 40, select: { id: true, type: true, ok: true, message: true, actorName: true, createdAt: true } }),
      prisma.dropshippingBdOrder.groupBy({ by: ["status"], _count: { _all: true } })
    ]);
    data = { settings, catalogCount, imported, live, links, orders, events, byStatus };
  } catch {
    return <main className="subpage"><h1>{t("Dropshipping.com.bd")}</h1><p className="form-error" role="alert">{t("The Dropshipping.com.bd database tables are not available yet (migration not applied).")}</p></main>;
  }
  const { settings, catalogCount, imported, live, links, orders, events, byStatus } = data;
  const credentials = dsbdCredentialStatus();
  const allSet = credentials.apiKey && credentials.secretKey && credentials.resellerId;
  const envOff = dsbdDisabledByEnv();
  const running = allSet && !envOff && settings.enabled;
  const count = (status: string) => byStatus.find((row) => row.status === status)?._count._all ?? 0;
  const attention = count("NEEDS_ATTENTION") + count("FAILED") + links.filter((link) => link.syncStatus === "PRICE_BELOW_MINIMUM").length;

  const stats = [
    { label: t("Catalog products"), value: catalogCount, sub: settings.catalogTotal ? `${t("of")} ${settings.catalogTotal}` : undefined, icon: <ShoppingBag size={20} aria-hidden />, tone: "" },
    { label: t("Imported products"), value: imported, sub: `${live} ${t("live")}`, icon: <PackageCheck size={20} aria-hidden />, tone: "ok" },
    { label: t("Orders in progress"), value: count("SENT") + count("PENDING_REVIEW") + count("PACKAGING") + count("SHIPPED"), icon: <Truck size={20} aria-hidden />, tone: "" },
    { label: t("Delivered"), value: count("DELIVERED"), icon: <CheckCircle2 size={20} aria-hidden />, tone: "ok" },
    { label: t("Need attention"), value: attention, icon: <AlertTriangle size={20} aria-hidden />, tone: attention ? "bad" : "" }
  ];
  const credentialBadge = (set: boolean) => <span className={`dsb-badge ${set ? "ok" : "bad"}`}>{set ? t("Set") : t("Missing")}</span>;

  return <main className="subpage">
    <PortalNavigation type="admin" />
    <div className="dsb">
      <header className="dsb-hero">
        <div>
          <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin · Products & Fulfillment")}</span>
          <h1>{t("Dropshipping.com.bd")}</h1>
          <p>{t("Browse the supplier catalog, import products into a GramerBazaar-owned store and send orders to the supplier by hand. Separate from DropBazar BD. Customers never see the supplier.")}</p>
        </div>
        <span className={`dsb-badge ${running ? "ok" : "bad"}`} style={{ fontSize: 13, padding: "6px 12px" }}>{running ? t("Running") : envOff ? t("Off (environment)") : !allSet ? t("Credentials missing") : t("Paused")}</span>
      </header>

      <section className="dsb-stats" aria-label={t("Summary")}>
        {stats.map((stat) => <div key={stat.label} className="dsb-stat">
          <div className={`dsb-stat-icon ${stat.tone}`}>{stat.icon}</div>
          <div><span>{stat.label}</span><strong>{stat.value}</strong>{stat.sub ? <span>{stat.sub}</span> : null}</div>
        </div>)}
      </section>

      {master && settings.lastError ? <Alert tone="bad"><strong>{t("Latest error")}:</strong> {settings.lastError}</Alert> : null}

      <div className="dsb-grid-2">
        <section className="dsb-card" aria-labelledby="dsb-health">
          <div className="dsb-card-head"><div><h2 id="dsb-health"><PlugZap size={18} aria-hidden />{t("API connection status")}</h2><p>{t("Credentials are read on the server only and are never shown here.")}</p></div></div>
          <ul className="dsb-checks">
            <li><span>DROPSHIPPING_BD_API_KEY</span>{credentialBadge(credentials.apiKey)}</li>
            <li><span>DROPSHIPPING_BD_SECRET_KEY</span>{credentialBadge(credentials.secretKey)}</li>
            <li><span>DROPSHIPPING_BD_RESELLER_ID</span>{credentialBadge(credentials.resellerId)}</li>
            <li><span>{t("Integration")}</span><span className={`dsb-badge ${running ? "ok" : "bad"}`}>{envOff ? t("Off (environment)") : settings.enabled ? t("On") : t("Off")}</span></li>
            <li><span>{t("Last successful connection test")}</span><strong>{when(settings.lastConnectionOkAt)}</strong></li>
            {master && settings.lastConnectionError ? <li><span>{t("Last connection error")}</span><small>{settings.lastConnectionError}</small></li> : null}
          </ul>
          <h3 style={{ fontSize: 15, margin: "0 0 8px" }}>{t("Sync status")}</h3>
          <ul className="dsb-checks">
            <li><span>{t("Catalog copy")}</span><strong>{settings.catalogPassStartedAt ? `${t("in progress, page")} ${settings.catalogNextPage}${settings.catalogLastPage ? ` / ${settings.catalogLastPage}` : ""}` : when(settings.lastCatalogSyncAt)}</strong></li>
            <li><span>{t("Stock & prices of imported products")}</span><strong>{when(settings.lastAvailabilitySyncAt)}</strong></li>
            <li><span>{t("Order status")}</span><strong>{when(settings.lastOrderSyncAt)}</strong></li>
            <li><span>{t("Delivery cities")}</span><strong>{when(settings.lastCitiesSyncAt)}</strong></li>
          </ul>
          <DsbdHealthActions master={master} />
        </section>

        {master ? <section className="dsb-card" aria-labelledby="dsb-settings">
          <div className="dsb-card-head"><div><h2 id="dsb-settings">{t("Settings")}</h2><p>{t("Pricing, stock and the default store.")}</p></div></div>
          <DsbdSettingsForm initial={{ enabled: settings.enabled, markupPercent: settings.markupPercent, inStockQuantity: settings.inStockQuantity, defaultVendorId: settings.defaultVendorId ?? null }} />
        </section> : null}
      </div>

      <section className="dsb-card" aria-labelledby="dsb-catalog">
        <div className="dsb-card-head">
          <div><h2 id="dsb-catalog"><ShoppingBag size={18} aria-hidden />{t("Browse supplier products")}</h2>
            <p>{t("Search by name or code, filter by category, check the supplier price, suggested price and stock, then import into a store. The selling price must be at least the supplier price + 10%.")}</p></div>
          <span className="dsb-badge ok">{imported} {t("imported")}</span>
        </div>
        <DsbdCatalogBrowser defaultStoreId={settings.defaultVendorId ?? ""} master={master} />
      </section>

      <section className="dsb-card" aria-labelledby="dsb-imported">
        <div className="dsb-card-head">
          <div><h2 id="dsb-imported"><PackageCheck size={18} aria-hidden />{t("Imported products")}</h2>
            <p>{t("A price you set is kept by the sync. Stock and the supplier price are updated every 6 hours; products the supplier stops are hidden and come back when available.")}</p></div>
          <span className="dsb-badge ok">{links.length}</span>
        </div>
        {links.length === 0 ? <p className="dsb-empty">{t("No imported products yet.")}</p> : <div className="dsb-table-wrap">
          <table className="dsb-table">
            <thead><tr><th>{t("Product")}</th><th>{t("Sold by")}</th><th>{t("Supplier price")}</th><th>{t("Selling price")}</th><th>{t("Stock")}</th><th>{t("Sync")}</th><th /></tr></thead>
            <tbody>{links.map((link) => <tr key={link.productCode}>
              <td><strong>{link.product.name}</strong><br /><small>#{link.productCode} · {link.product.status}{link.product.approvalStatus === "PENDING" ? ` · ${t("waiting for approval")}` : ""}</small></td>
              <td>{link.product.vendor?.name ?? "—"}</td>
              <td>৳{link.costPrice}{link.suggestedPrice ? <><br /><small>{t("Suggested")} ৳{link.suggestedPrice}</small></> : null}</td>
              <td>{master ? <DsbdPriceEditor productId={link.product.id} price={Number(link.product.price)} minimum={dsbdMinimumPrice(link.costPrice)} locked={link.priceLocked} /> : <>৳{Number(link.product.price)}</>}</td>
              <td>{link.product.stock}</td>
              <td><span className={`dsb-badge ${TONE[link.syncStatus] ?? ""}`}>{link.syncStatus.replace(/_/g, " ")}</span><br /><small>{when(link.lastSyncedAt)}</small></td>
              <td><a className="dsb-btn sm" href={`/products/${link.product.id}`} target="_blank" rel="noreferrer">{t("View")}</a></td>
            </tr>)}</tbody>
          </table>
        </div>}
      </section>

      <section className="dsb-card" aria-labelledby="dsb-orders">
        <div className="dsb-card-head"><div><h2 id="dsb-orders"><Truck size={18} aria-hidden />{t("Orders")}</h2><p>{t("Orders with Dropshipping.com.bd products (last 60 days). Nothing is sent automatically; the Master Admin sends each order. Status and tracking update hourly.")}</p></div></div>
        {orders.length === 0 ? <p className="dsb-empty">{t("No orders with Dropshipping.com.bd products yet.")}</p> : <div className="dsb-table-wrap">
          <table className="dsb-table">
            <thead><tr><th>{t("Order")}</th><th>{t("Placed")}</th><th>{t("Total")}</th><th>{t("Supplier gross difference")}</th><th>{t("Supplier order")}</th><th>{t("Status")}</th><th>{t("Courier / tracking")}</th><th>{t("Notes")}</th><th>{t("Actions")}</th></tr></thead>
            <tbody>{orders.map((order) => {
              const row = order.dropshippingBdOrder;
              const mixed = order.items.some((item) => !item.product.dropshippingBdLink);
              return <tr key={order.id}>
                <td><Link href="/admin/orders"><strong>{order.orderNumber}</strong></Link><br /><small>{order.paymentMethod} · {order.paymentStatus} · {order.status}</small></td>
                <td>{when(order.createdAt)}<br /><small>{[order.city, order.district].filter(Boolean).join(", ")}</small></td>
                <td>৳{Number(order.total).toLocaleString("en-US")}</td>
                <td>{(() => { const gross = supplierGrossDifference(order.items); return gross.supplierCost ? <>৳{gross.grossDifference.toLocaleString("en-US")}<br /><small>{t("Supplier cost")} ৳{gross.supplierCost.toLocaleString("en-US")} · {t("before delivery & fees")}</small></> : <small>—</small>; })()}</td>
                <td>{row?.supplierOrderId ?? "—"}{row?.supplierStatus ? <><br /><small>{row.supplierStatus}</small></> : null}</td>
                <td>{row ? <span className={`dsb-badge ${TONE[row.status] ?? ""}`}>{row.status.replace(/_/g, " ")}</span> : <span className="dsb-badge">{t("Not sent")}</span>}</td>
                <td>{row?.courier ?? "—"}{row?.trackingId ? <><br /><small>{row.trackingUrl ? <a href={row.trackingUrl} target="_blank" rel="noreferrer">{row.trackingId}</a> : row.trackingId}</small></> : null}</td>
                <td style={{ maxWidth: 260 }}><small>{mixed && !row ? t("Has products from other sellers: place it by hand.") : row?.attentionReason ?? row?.review ?? row?.lastError ?? ""}</small></td>
                <td>{!master ? null
                  : (!row || row.status === "FAILED") && !mixed && !["CANCELLED", "REFUNDED"].includes(order.status) ? <DsbdOrderSend orderId={order.id} orderNumber={order.orderNumber} />
                    : row && (row.status === "NEEDS_ATTENTION" || row.status === "SENDING") && !row.supplierOrderId ? <DsbdOrderResolve orderId={order.id} /> : null}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
      </section>

      <section className="dsb-card" aria-labelledby="dsb-history">
        <div className="dsb-card-head"><div><h2 id="dsb-history"><History size={18} aria-hidden />{t("Import history & activity")}</h2><p>{t("Imports, price changes, settings, connection tests, syncs and orders (latest 40).")}</p></div></div>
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
