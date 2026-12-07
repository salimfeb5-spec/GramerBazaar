import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clock, PackageCheck, Send, ShoppingBag, Truck } from "lucide-react";
import { requireAdmin } from "@/lib/portal-access";
import { PortalNavigation } from "@/components/PortalNavigation";
import { Alert, DropbazarCatalogBrowser, DropbazarCopy, DropbazarHealthActions, DropbazarImportedProducts, DropbazarOrderActions, DropbazarSettingsForm } from "@/components/DropbazarAdmin";
import { resolveImportStore } from "@/lib/dropbazar/import";
import { prisma } from "@/lib/prisma";
import { dropbazarConfigured, dropbazarDisabledByEnv } from "@/lib/dropbazar/client";
import { dropbazarSettings } from "@/lib/dropbazar/log";
import { getT } from "@/lib/i18n/server";
import "./dropbazar.css";

export const dynamic = "force-dynamic";

const WEBHOOK_URL = "https://gramerbazaar.com/api/dropbazar/webhook";
const when = (value: Date | null | undefined) => value ? value.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" }) : "—";
const STATUS_TONE: Record<string, "ok" | "warn" | "bad" | "info" | ""> = {
  QUEUED: "", SENT: "info", PROCESSING: "info", SHIPPED: "info", DELIVERED: "ok", RETURNED: "warn", CANCELLED: "", NEEDS_ATTENTION: "bad"
};

export default async function DropbazarAdminPage() {
  const t = await getT();
  const session = await requireAdmin();
  let data;
  try {
    const [settings, imported, liveProducts, byStatus, orders, importedProducts] = await Promise.all([
      dropbazarSettings(),
      prisma.dropbazarProductLink.count(),
      prisma.product.count({ where: { dropbazarLink: { isNot: null }, status: "ACTIVE", isActive: true, isApproved: true } }),
      prisma.dropbazarOrder.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.dropbazarOrder.findMany({
        orderBy: [{ updatedAt: "desc" }], take: 50,
        include: { order: { select: { id: true, orderNumber: true, total: true, status: true, paymentMethod: true, createdAt: true } } }
      }),
      prisma.dropbazarProductLink.findMany({
        orderBy: { createdAt: "desc" }, take: 500,
        select: { supplierId: true, product: { select: { id: true, name: true, price: true, status: true, isActive: true, isApproved: true, vendorId: true, vendor: { select: { name: true } } } } }
      })
    ]);
    // Store an import goes to when nothing else is chosen (same rule the import uses).
    const defaultStore = await resolveImportStore(prisma, { actorId: session.user.id }).catch(() => null);
    data = { settings, imported, liveProducts, byStatus, orders, importedProducts, defaultStore };
  } catch {
    return <main className="subpage"><h1>{t("DropBazar BD")}</h1><p className="form-error" role="alert">{t("The DropBazar database tables are not available yet (migration not applied).")}</p></main>;
  }
  const { settings, imported, liveProducts, byStatus, orders, importedProducts, defaultStore } = data;
  const importedRows = importedProducts.map((link) => ({
    id: link.product.id, name: link.product.name, storeId: link.product.vendorId, storeName: link.product.vendor?.name ?? null, price: Number(link.product.price),
    live: link.product.status === "ACTIVE" && link.product.isActive && link.product.isApproved, supplierId: link.supplierId
  }));
  const count = (status: string) => byStatus.find((row) => row.status === status)?._count._all ?? 0;
  const tokenSet = dropbazarConfigured();
  const webhookSecretSet = Boolean(process.env.DROPBAZAR_WEBHOOK_SECRET?.trim());
  const envOff = dropbazarDisabledByEnv();
  const running = tokenSet && !envOff && settings.enabled;
  const attention = count("NEEDS_ATTENTION") + count("RETURNED");

  const stats = [
    { label: t("Imported products"), value: imported, sub: `${liveProducts} ${t("live")}`, icon: <PackageCheck size={20} aria-hidden />, tone: "ok" },
    { label: t("Orders waiting to send"), value: count("QUEUED"), icon: <Clock size={20} aria-hidden />, tone: "" },
    { label: t("Orders in progress"), value: count("SENT") + count("PROCESSING") + count("SHIPPED"), icon: <Truck size={20} aria-hidden />, tone: "" },
    { label: t("Delivered"), value: count("DELIVERED"), icon: <CheckCircle2 size={20} aria-hidden />, tone: "ok" },
    { label: t("Need attention"), value: attention, icon: <AlertTriangle size={20} aria-hidden />, tone: attention ? "bad" : "" }
  ];

  return <main className="subpage">
    <PortalNavigation type="admin" />
    <div className="dbz">
      <header className="dbz-hero">
        <div>
          <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin · Backend fulfillment")}</span>
          <h1>{t("DropBazar BD")}</h1>
          <p>{t("Imported products are published in the Official Store as normal GramerBazaar products; customers never see the supplier. Cash-on-delivery orders are sent to DropBazar automatically and its courier delivers and collects the cash.")}</p>
        </div>
        <span className={`dbz-badge ${running ? "ok" : "bad"}`} style={{ fontSize: 13, padding: "6px 12px" }}>{running ? t("Running") : envOff ? t("Off (environment)") : !tokenSet ? t("API token missing") : t("Paused")}</span>
      </header>

      <section className="dbz-stats" aria-label={t("Summary")}>
        {stats.map((stat) => <div key={stat.label} className="dbz-stat">
          <div className={`dbz-stat-icon ${stat.tone}`}>{stat.icon}</div>
          <div><span>{stat.label}</span><strong>{stat.value}</strong>{stat.sub ? <span>{stat.sub}</span> : null}</div>
        </div>)}
      </section>

      {settings.lastError ? <Alert tone="bad"><strong>{t("Latest error")}:</strong> {settings.lastError}</Alert> : null}
      {!webhookSecretSet ? <Alert tone="warn">{t("Register the webhook URL below in DropBazar → API Integration → Webhook, then add the signing secret it shows as DROPBAZAR_WEBHOOK_SECRET in Vercel and redeploy.")}</Alert> : null}

      <div className="dbz-grid-2">
        <section className="dbz-card" aria-labelledby="dbz-health">
          <div className="dbz-card-head"><div><h2 id="dbz-health"><Send size={18} aria-hidden />{t("Connection status & health")}</h2></div></div>
          <ul className="dbz-checks">
            <li><span>{t("API token")}</span><span className={`dbz-badge ${tokenSet ? "ok" : "bad"}`}>{tokenSet ? t("Set") : t("Missing")}</span></li>
            <li><span>{t("Webhook secret")}</span><span className={`dbz-badge ${webhookSecretSet ? "ok" : "warn"}`}>{webhookSecretSet ? t("Set") : t("Missing")}</span></li>
            <li><span>{t("Integration")}</span><span className={`dbz-badge ${running ? "ok" : "bad"}`}>{envOff ? t("Off (environment)") : settings.enabled ? t("On") : t("Off")}</span></li>
            <li><span>{t("Last webhook")}</span><strong>{when(settings.lastWebhookAt)}</strong></li>
            <li><span>{t("Last order sync")}</span><strong>{when(settings.lastOrderSyncAt)}</strong></li>
            <li><span>{t("Last catalog sync")}</span><strong>{when(settings.lastCatalogSyncAt)}</strong></li>
          </ul>
          <div className="dbz-field" style={{ marginBottom: 16 }}>{t("Webhook URL")}<DropbazarCopy value={WEBHOOK_URL} /></div>
          <DropbazarHealthActions />
        </section>

        <section className="dbz-card" aria-labelledby="dbz-settings">
          <div className="dbz-card-head"><div><h2 id="dbz-settings">{t("Settings")}</h2><p>{t("Pricing, automatic import and order forwarding.")}</p></div></div>
          <DropbazarSettingsForm initial={{ enabled: settings.enabled, markupPercent: settings.markupPercent, autoImportCategoryIds: settings.autoImportCategoryIds, autoImportPerRun: settings.autoImportPerRun, autoForwardOrders: settings.autoForwardOrders, defaultVendorId: settings.defaultVendorId ?? null }} />
        </section>
      </div>

      <section className="dbz-card" aria-labelledby="dbz-catalog">
        <div className="dbz-card-head">
          <div><h2 id="dbz-catalog"><ShoppingBag size={18} aria-hidden />{t("Import products")}</h2>
            <p>{t("Selected products are copied into GramerBazaar (images, title, description, variants, stock and price), published immediately and shown on the storefront, in categories and in search. Supplier names, links and phone numbers are removed.")}</p></div>
          <span className="dbz-badge ok">{imported} {t("imported")}</span>
        </div>
        <DropbazarCatalogBrowser defaultStoreId={defaultStore?.id ?? ""} />
      </section>

      <section className="dbz-card" aria-labelledby="dbz-imported">
        <div className="dbz-card-head">
          <div><h2 id="dbz-imported"><PackageCheck size={18} aria-hidden />{t("Imported products")}</h2>
            <p>{t("Each product is shown to customers as sold by its store. Select products and move them to another store; the change is live immediately.")}</p></div>
          <span className="dbz-badge ok">{importedRows.length}</span>
        </div>
        <DropbazarImportedProducts rows={importedRows} />
      </section>

      <section className="dbz-card" aria-labelledby="dbz-orders">
        <div className="dbz-card-head"><div><h2 id="dbz-orders"><Truck size={18} aria-hidden />{t("Orders")}</h2><p>{t("Latest 50 orders sent to DropBazar.")}</p></div></div>
        {orders.length === 0 ? <p className="dbz-empty">{t("No DropBazar orders yet.")}</p> :
          <div className="dbz-table-wrap">
            <table className="dbz-table">
              <thead><tr><th>{t("Order")}</th><th>{t("Placed")}</th><th>{t("Total")}</th><th>{t("DropBazar")}</th><th>{t("Status")}</th><th>{t("Courier / tracking")}</th><th>{t("Notes")}</th><th>{t("Actions")}</th></tr></thead>
              <tbody>{orders.map((row) => <tr key={row.id}>
                <td><Link href="/admin/orders"><strong>{row.order.orderNumber}</strong></Link><br /><small>{row.order.paymentMethod} · {row.order.status}</small></td>
                <td>{when(row.order.createdAt)}</td>
                <td>৳{Number(row.order.total).toLocaleString("en-US")}{row.codAmount !== null ? <><br /><small>{t("COD")} ৳{row.codAmount}</small></> : null}</td>
                <td>{row.supplierNumber ?? row.supplierOrderId ?? "—"}<br /><small>{row.supplierStatus ?? ""}{row.orderProcess ? ` · ${row.orderProcess}` : ""}</small></td>
                <td><span className={`dbz-badge ${STATUS_TONE[row.status] ?? ""}`}>{row.status.replace(/_/g, " ")}</span>{row.attempts ? <><br /><small>{t("Attempts")}: {row.attempts}</small></> : null}</td>
                <td>{row.courierName ?? "—"}{row.trackingCode || row.consignmentId ? <><br /><small>{row.trackingCode ?? row.consignmentId}</small></> : null}</td>
                <td style={{ maxWidth: 260 }}><small>{row.attentionReason ?? row.lastError ?? ""}</small></td>
                <td>{["QUEUED", "NEEDS_ATTENTION", "SENT", "PROCESSING", "SHIPPED", "RETURNED"].includes(row.status) ? <DropbazarOrderActions id={row.id} canSend={!row.supplierOrderId} /> : null}</td>
              </tr>)}</tbody>
            </table>
          </div>}
      </section>
    </div>
  </main>;
}
