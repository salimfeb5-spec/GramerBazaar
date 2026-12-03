import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { AdminVendorAction, AdminVendorEarningsAccess, AdminVendorPayPalVerification } from "@/components/AdminVendorAction";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { BankStatusBadge } from "@/components/BankStatusBadge";
import { bankStatusWhere, vendorBankStatus } from "@/lib/bank-account-status";
import { getT } from "@/lib/i18n/server";

const earningsFilters = [
  ["all", "All vendors"],
  ["visible", "Earnings Visible"],
  ["hidden", "Earnings Hidden"]
] as const;

const bankFilters = [
  ["connected", "✅ Bank Connected"],
  ["not-connected", "⚠ Bank Not Connected"]
] as const;

export default async function AdminVendorsPage({ searchParams }: { searchParams: Promise<{ earnings?: string; bank?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const { earnings, bank } = await searchParams;
  const filter = earnings === "visible" || earnings === "hidden" ? earnings : "all";
  const bankFilter = bank === "connected" || bank === "not-connected" ? bank : null;
  const where: Prisma.VendorWhereInput = {
    ...(filter === "all" ? {} : { hideEarningsTab: filter === "hidden" }),
    ...(bankFilter ? bankStatusWhere(bankFilter) : {})
  };
  const [vendors, hiddenCount, totalCount, bankConnectedCount, bankNotConnectedCount] = await Promise.all([prisma.vendor.findMany({
    where,
    include: {
      user: { select: { name: true, firstName: true, lastName: true, email: true, phone: true, about: true } },
      _count: { select: { products: true } }
    },
    orderBy: { createdAt: "desc" }
  }), prisma.vendor.count({ where: { hideEarningsTab: true } }), prisma.vendor.count(), prisma.vendor.count({ where: bankStatusWhere("connected") }), prisma.vendor.count({ where: bankStatusWhere("not-connected") })]);
  const counts = { all: totalCount, visible: totalCount - hiddenCount, hidden: hiddenCount };
  const bankCounts = { connected: bankConnectedCount, "not-connected": bankNotConnectedCount };
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Vendors")}</h1>
    <PortalNavigation type="admin" />
    <nav aria-label={t("Export vendors")} style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "0 0 12px" }}>
      <a className="button-outline" href="/api/admin/database/vendors/export?scope=all&format=xlsx">{t("Download vendors (Excel)")}</a>
      <a className="button-outline" href="/api/admin/database/vendors/export?scope=all&format=csv">{t("Download vendors (CSV)")}</a>
    </nav>
    <nav aria-label={t("Filter vendors by earnings access")} style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "0 0 16px" }}>
      {earningsFilters.map(([key, label]) => <Link key={key} href={key === "all" ? "/admin/vendors" : `/admin/vendors?earnings=${key}`} className={filter === key && !bankFilter ? "button-primary" : "button-outline"} aria-current={filter === key && !bankFilter ? "page" : undefined}>{t(label)} ({t.num(counts[key])})</Link>)}
    </nav>
    <nav aria-label={t("Filter vendors by bank account")} style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "0 0 16px" }}>
      {bankFilters.map(([key, label]) => <Link key={key} href={`/admin/vendors?bank=${key}`} className={bankFilter === key ? "button-primary" : "button-outline"} aria-current={bankFilter === key ? "page" : undefined}>{t(label)} ({t.num(bankCounts[key])})</Link>)}
    </nav>
    {!vendors.length ? <div className="empty-state">{bankFilter ? t("No vendors match this bank account filter.") : filter === "all" ? t("No vendor applications yet.") : filter === "hidden" ? t("No vendors have the Earnings tab hidden.") : t("No vendors with visible earnings.")}</div> :
      <div style={{ display: "grid", gap: 12 }}>{vendors.map((vendor) => <article className="portal-card" key={vendor.id}>
        <h2>{vendor.name} {vendor.isMarketplaceOwned ? <span className="bank-status bank-status-ok"><span aria-hidden="true">🏪</span>{t("Marketplace-owned store")}</span> : <BankStatusBadge status={vendorBankStatus(vendor)} />}{vendor.hideEarningsTab && <span style={{ marginLeft: 10, fontSize: 13, padding: "2px 10px", borderRadius: 999, background: "#fef3f2", color: "#b42318", verticalAlign: "middle" }}>{t("Earnings hidden")}</span>}</h2>
        <p>{vendor.description}</p>
        <p>{vendor.user.name} · {vendor.user.email} · {vendor.isApproved ? t("Approved") : t("Pending review")}</p>
        <details>
          <summary>{t("Vendor profile contact details")}</summary>
          <p>{[vendor.user.firstName, vendor.user.lastName].filter(Boolean).join(" ") || vendor.user.name}{" "}{t("· Mobile:")}{" "}{vendor.user.phone || t("Not provided")}</p>
          <p>{[vendor.addressLine, vendor.addressLine2, vendor.city, vendor.state, vendor.postalCode, vendor.country].filter(Boolean).join(", ") || t("No shop location provided")}</p>
          {vendor.user.about && <p>{t("Private account about:")}{" "}{vendor.user.about}</p>}
        </details>
        <p>{[vendor.city, vendor.state, vendor.country].filter(Boolean).join(", ")} · {t.num(vendor._count.products)}{" "}{t("products")}</p>
        {vendor.isMarketplaceOwned ? <p>{t("Payments go directly to the GramerBazaar Stripe and PayPal accounts. No vendor payout account is needed and no vendor payouts are created. Card, PayPal, Venmo and Pay Later are offered for this store's products.")}</p> : <>
        <p>{t("Stripe Connect")}{" "}{vendor.stripeAccountStatus ?? (vendor.stripeAccountId ? t("Status awaiting synchronization") : t("Not connected"))}{" "}{t("· charges")}{" "}{vendor.stripeChargesEnabled ? t("enabled") : t("disabled")}{" "}{t("· payouts")}{" "}{vendor.stripePayoutsEnabled ? t("enabled") : t("disabled")}{" "}{t("· details")}{" "}{vendor.stripeDetailsSubmitted ? t("submitted") : t("incomplete")}{vendor.stripeStatusSyncedAt ? ` · synced ${t.date(vendor.stripeStatusSyncedAt, { dateStyle: "short", timeStyle: "medium" })}` : ""}</p>
        <p>{t("PayPal")}{" "}{vendor.paypalEmail ? `${vendor.paypalEmail} · ${vendor.paypalVerifiedAt ? `verified ${t.date(vendor.paypalVerifiedAt, { year: "numeric", month: "numeric", day: "numeric" })} — PayPal, Venmo and Pay Later offered for this seller` : "not verified — PayPal checkout hidden for this seller"}` : t("not added — PayPal checkout hidden for this seller")}{vendor.venmoUsername ? ` · Venmo @${vendor.venmoUsername}` : ""}</p>
        </>}
        <AdminVendorEarningsAccess vendorId={vendor.id} vendorName={vendor.name} hidden={vendor.hideEarningsTab} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link className="button-outline" href={`/admin/database/${vendor.userId}`}>{t("View profile")}</Link>
          <AdminVendorAction vendorId={vendor.id} approved={vendor.isApproved} />
          {vendor.paypalEmail && !vendor.isMarketplaceOwned && <AdminVendorPayPalVerification vendorId={vendor.id} verified={Boolean(vendor.paypalVerifiedAt)} paypalEmail={vendor.paypalEmail} />}
        </div>
      </article>)}</div>}
  </main>;
}
