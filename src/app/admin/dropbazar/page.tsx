import Link from "next/link";
import { requireAdmin } from "@/lib/portal-access";
import { PortalNavigation } from "@/components/PortalNavigation";
import { DropbazarCatalogBrowser, DropbazarConnectionTest, DropbazarOrderActions, DropbazarSettingsForm, DropbazarSyncButton } from "@/components/DropbazarAdmin";
import { prisma } from "@/lib/prisma";
import { dropbazarConfigured, dropbazarDisabledByEnv } from "@/lib/dropbazar/client";
import { dropbazarSettings } from "@/lib/dropbazar/log";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const when = (value: Date | null | undefined) => value ? value.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" }) : "—";

export default async function DropbazarAdminPage() {
  const t = await getT();
  await requireAdmin();
  let data;
  try {
    const [settings, imported, byStatus, orders] = await Promise.all([
      dropbazarSettings(),
      prisma.dropbazarProductLink.count(),
      prisma.dropbazarOrder.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.dropbazarOrder.findMany({
        orderBy: [{ updatedAt: "desc" }], take: 50,
        include: { order: { select: { id: true, orderNumber: true, total: true, status: true, paymentMethod: true, createdAt: true } } }
      })
    ]);
    data = { settings, imported, byStatus, orders };
  } catch {
    return <main className="subpage"><h1>{t("DropBazar BD")}</h1><p className="form-error" role="alert">{t("The DropBazar database tables are not available yet (migration not applied).")}</p></main>;
  }
  const { settings, imported, byStatus, orders } = data;
  const count = (status: string) => byStatus.find((row) => row.status === status)?._count._all ?? 0;
  const tokenSet = dropbazarConfigured();
  const webhookSecretSet = Boolean(process.env.DROPBAZAR_WEBHOOK_SECRET?.trim());
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin · Backend fulfillment")}</span>
    <h1>{t("DropBazar BD")}</h1>
    <p className="subpage-lead">{t("Admin-only. Products imported from DropBazar BD are sold by the Official Store. Cash-on-delivery orders are sent to DropBazar automatically; its courier delivers and collects the cash. Order status and tracking update by webhook and by the daily sync.")}</p>
    <PortalNavigation type="admin" />

    <section aria-labelledby="db-health">
      <h2 id="db-health">{t("Connection status & health")}</h2>
      <section className="portal-stat">
        <article><span>{t("API token")}</span><strong>{tokenSet ? t("Set") : t("Missing")}</strong></article>
        <article><span>{t("Webhook secret")}</span><strong>{webhookSecretSet ? t("Set") : t("Missing")}</strong></article>
        <article><span>{t("Integration")}</span><strong>{dropbazarDisabledByEnv() ? t("Off (environment)") : settings.enabled ? t("On") : t("Off")}</strong></article>
        <article><span>{t("Imported products")}</span><strong>{imported}</strong></article>
        <article><span>{t("Orders waiting to send")}</span><strong>{count("QUEUED")}</strong></article>
        <article><span>{t("Orders in progress")}</span><strong>{count("SENT") + count("PROCESSING") + count("SHIPPED")}</strong></article>
        <article><span>{t("Delivered")}</span><strong>{count("DELIVERED")}</strong></article>
        <article><span>{t("Need attention")}</span><strong>{count("NEEDS_ATTENTION") + count("RETURNED")}</strong></article>
      </section>
      <p>{t("Last webhook")}: {when(settings.lastWebhookAt)} · {t("Last order sync")}: {when(settings.lastOrderSyncAt)} · {t("Last catalog sync")}: {when(settings.lastCatalogSyncAt)}</p>
      {settings.lastError ? <p className="form-error">{t("Latest error")}: {settings.lastError}</p> : null}
      {!webhookSecretSet ? <p className="form-error">{t("Register the webhook URL below in DropBazar → API Integration → Webhook, then add the signing secret it shows as DROPBAZAR_WEBHOOK_SECRET in Vercel and redeploy.")}</p> : null}
      <p>{t("Webhook URL")}: <code>https://gramerbazaar.com/api/dropbazar/webhook</code></p>
      <DropbazarConnectionTest />
      <DropbazarSyncButton />
    </section>

    <section aria-labelledby="db-settings">
      <h2 id="db-settings">{t("Settings")}</h2>
      <DropbazarSettingsForm initial={{ enabled: settings.enabled, markupPercent: settings.markupPercent, autoImportCategoryIds: settings.autoImportCategoryIds, autoImportPerRun: settings.autoImportPerRun, autoForwardOrders: settings.autoForwardOrders }} />
    </section>

    <section aria-labelledby="db-orders">
      <h2 id="db-orders">{t("Orders")}</h2>
      {orders.length === 0 ? <p>{t("No DropBazar orders yet.")}</p> :
        <table className="admin-payments-table">
          <thead><tr><th>{t("Order")}</th><th>{t("Placed")}</th><th>{t("Total")}</th><th>{t("DropBazar")}</th><th>{t("Status")}</th><th>{t("Courier / tracking")}</th><th>{t("Notes")}</th><th>{t("Actions")}</th></tr></thead>
          <tbody>{orders.map((row) => <tr key={row.id}>
            <td><Link href="/admin/orders">{row.order.orderNumber}</Link><br /><small>{row.order.paymentMethod} · {row.order.status}</small></td>
            <td>{when(row.order.createdAt)}</td>
            <td>৳{Number(row.order.total).toLocaleString("en-US")}{row.codAmount !== null ? <><br /><small>{t("COD")} ৳{row.codAmount}</small></> : null}</td>
            <td>{row.supplierNumber ?? row.supplierOrderId ?? "—"}<br /><small>{row.supplierStatus ?? ""}{row.orderProcess ? ` · ${row.orderProcess}` : ""}</small></td>
            <td><strong>{row.status}</strong>{row.attempts ? <><br /><small>{t("Attempts")}: {row.attempts}</small></> : null}</td>
            <td>{row.courierName ?? "—"}{row.trackingCode || row.consignmentId ? <><br /><small>{row.trackingCode ?? row.consignmentId}</small></> : null}</td>
            <td><small>{row.attentionReason ?? row.lastError ?? ""}</small></td>
            <td>{["QUEUED", "NEEDS_ATTENTION", "SENT", "PROCESSING", "SHIPPED", "RETURNED"].includes(row.status) ? <DropbazarOrderActions id={row.id} canSend={!row.supplierOrderId} /> : null}</td>
          </tr>)}</tbody>
        </table>}
    </section>

    <section aria-labelledby="db-catalog">
      <h2 id="db-catalog">{t("Import products")}</h2>
      <p>{t("Choose products to sell. Images are copied to GramerBazaar; supplier names, links and phone numbers are removed from titles and descriptions. Stock and prices refresh daily.")}</p>
      <DropbazarCatalogBrowser />
    </section>
  </main>;
}
