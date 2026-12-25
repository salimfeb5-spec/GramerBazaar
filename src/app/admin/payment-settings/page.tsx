import Link from "next/link";
import { requireAdmin } from "@/lib/portal-access";
import { isOwnerRole } from "@/lib/admin-roles";
import { PortalNavigation } from "@/components/PortalNavigation";
import { Alert } from "@/components/AdminAlert";
import { PaymentGatewayForm } from "@/components/PaymentAdmin";
import { prisma } from "@/lib/prisma";
import { BKASH_ENV, codCollectionStatus, credentialPresence, gatewayRows, MERCHANT_STATUSES, paymentGatewaySettings, SSLCOMMERZ_ENV } from "@/lib/payment-settings";
import { getT } from "@/lib/i18n/server";
import "../dropbazar/dropbazar.css";

export const dynamic = "force-dynamic";

const taka = (value: number) => `৳${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Admin → Payment Settings. Sub-Admins see the method status table only; the Master Admin manages settings. */
export default async function PaymentSettingsPage() {
  const t = await getT();
  const session = await requireAdmin();
  const master = isOwnerRole(session.user.role);
  const settings = await paymentGatewaySettings(prisma);
  const rows = gatewayRows(settings);
  const [cod, audit] = master ? await Promise.all([
    codCollectionStatus(prisma),
    prisma.paymentAuditEvent.findMany({ where: { action: { in: ["PAYMENT_SETTINGS_CHANGED", "COD_SETTLEMENT_RECORDED", "COD_SETTLEMENT_CONFIRMED", "COD_SETTLEMENT_VOIDED"] } }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, action: true, createdAt: true } })
  ]) : [null, []];
  const presence = credentialPresence();
  const badge = (ok: boolean, yes: string, no: string) => <span className={`dbz-badge ${ok ? "ok" : "bad"}`}>{t(ok ? yes : no)}</span>;
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "https://gramerbazaar.com";

  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Orders & Customers")}</span>
    <h1>{t("Payment Settings")}</h1>
    <PortalNavigation type="admin" />

    <section className="portal-card" aria-labelledby="pay-methods">
      <h2 id="pay-methods">{t("Payment methods")}</h2>
      <div className="dbz-table-wrap"><table className="dbz-table">
        <thead><tr><th>{t("Payment Method")}</th><th>{t("Status")}</th><th>{t("Connection")}</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.method}><td><strong>{t(row.label)}</strong></td><td><span className={`dbz-badge ${row.status === "Active" ? "ok" : ""}`}>{t(row.status)}</span></td><td>{t(row.connection)}</td></tr>)}</tbody>
      </table></div>
      {!master ? <p><small>{t("Only the Master Admin can change payment settings.")}</small></p> : null}
    </section>

    {master && cod ? <>
      <section className="portal-card" style={{ marginTop: 16 }} aria-labelledby="pay-cod">
        <h2 id="pay-cod">{t("Cash on Delivery")}</h2>
        <ul className="dbz-checks">
          <li><span>{t("Enabled")}</span>{badge(rows[0].status === "Active", "Enabled", "Disabled")}</li>
          <li><span>{t("Payment status")}</span><span>{t("Pending until GramerBazaar confirms the courier paid the money")}</span></li>
          <li><span>{t("Waiting for courier payment")}</span><strong>{cod.awaitingCollection} · {taka(cod.awaitingAmount)}</strong></li>
          <li><span>{t("Settlements to confirm")}</span><strong>{cod.settlementsToConfirm}</strong></li>
          <li><span>{t("Received by GramerBazaar")}</span><strong>{taka(cod.confirmedReceived)}</strong></li>
        </ul>
        <p><small>{t("COD is switched on or off with the CASH_ON_DELIVERY_ENABLED environment variable (on by default in Bangladesh). Existing COD orders are not changed here.")}</small></p>
        <Link className="dbz-btn primary" href="/admin/cod-settlements">{t("Open COD Settlements")}</Link>
      </section>

      <section className="portal-card" style={{ marginTop: 16 }} aria-labelledby="pay-gateways">
        <h2 id="pay-gateways">{t("bKash and SSLCommerz")}</h2>
        <div className="dbz-grid-2">
          <div><h3>{t("bKash API credentials (Vercel environment variables)")}</h3><ul className="dbz-checks">{BKASH_ENV.map((key) => <li key={key}><span>{key}</span>{badge(presence.bkash[key], "Set", "Missing")}</li>)}</ul></div>
          <div><h3>{t("SSLCommerz credentials (Vercel environment variables)")}</h3><ul className="dbz-checks">{SSLCOMMERZ_ENV.map((key) => <li key={key}><span>{key}</span>{badge(presence.sslcommerz[key], "Set", "Missing")}</li>)}</ul></div>
        </div>
        <PaymentGatewayForm initial={{ bkashMode: settings.bkashMode, bkashMerchantNumber: settings.bkashMerchantNumber, bkashMerchantStatus: settings.bkashMerchantStatus, sslcommerzMode: settings.sslcommerzMode, sslcommerzMerchantStatus: settings.sslcommerzMerchantStatus }} statuses={MERCHANT_STATUSES} />
        <h3>{t("Planned SSLCommerz addresses (not active yet)")}</h3>
        <ul className="dbz-checks">
          {["success", "fail", "cancel", "ipn"].map((name) => <li key={name}><span>{t(name === "ipn" ? "Server-side validation (IPN)" : `${name[0].toUpperCase()}${name.slice(1)} callback`)}</span><code>{`${site}/api/payments/sslcommerz/${name}`}</code></li>)}
        </ul>
        <Alert tone="warn">{t("No card numbers, CVV or card details are ever collected on GramerBazaar: SSLCommerz will use its hosted checkout. Live payments stay off until merchant approval and successful sandbox testing.")}</Alert>
      </section>

      <section className="portal-card" style={{ marginTop: 16 }} aria-labelledby="pay-audit">
        <h2 id="pay-audit">{t("Payment audit log")}</h2>
        {audit.length === 0 ? <p>{t("Nothing yet.")}</p> : <ul className="dbz-checks">{audit.map((entry) => <li key={entry.id}><span>{entry.action.replace(/_/g, " ")}</span><small>{entry.createdAt.toLocaleString("en-GB", { timeZone: "Asia/Dhaka" })}</small></li>)}</ul>}
      </section>
    </> : null}
  </main>;
}
