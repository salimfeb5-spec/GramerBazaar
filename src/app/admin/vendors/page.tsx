import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { AdminVendorAction, AdminVendorEarningsAccess, AdminVendorPayPalVerification } from "@/components/AdminVendorAction";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { BankStatusBadge } from "@/components/BankStatusBadge";
import { bankStatusWhere, vendorBankStatus } from "@/lib/bank-account-status";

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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketplace operations</span>
    <h1>Vendors</h1>
    <PortalNavigation type="admin" />
    <nav aria-label="Export vendors" style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "0 0 12px" }}>
      <a className="button-outline" href="/api/admin/database/vendors/export?scope=all&format=xlsx">Download vendors (Excel)</a>
      <a className="button-outline" href="/api/admin/database/vendors/export?scope=all&format=csv">Download vendors (CSV)</a>
    </nav>
    <nav aria-label="Filter vendors by earnings access" style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "0 0 16px" }}>
      {earningsFilters.map(([key, label]) => <Link key={key} href={key === "all" ? "/admin/vendors" : `/admin/vendors?earnings=${key}`} className={filter === key && !bankFilter ? "button-primary" : "button-outline"} aria-current={filter === key && !bankFilter ? "page" : undefined}>{label} ({counts[key]})</Link>)}
    </nav>
    <nav aria-label="Filter vendors by bank account" style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "0 0 16px" }}>
      {bankFilters.map(([key, label]) => <Link key={key} href={`/admin/vendors?bank=${key}`} className={bankFilter === key ? "button-primary" : "button-outline"} aria-current={bankFilter === key ? "page" : undefined}>{label} ({bankCounts[key]})</Link>)}
    </nav>
    {!vendors.length ? <div className="empty-state">{bankFilter ? "No vendors match this bank account filter." : filter === "all" ? "No vendor applications yet." : filter === "hidden" ? "No vendors have the Earnings tab hidden." : "No vendors with visible earnings."}</div> :
      <div style={{ display: "grid", gap: 12 }}>{vendors.map((vendor) => <article className="portal-card" key={vendor.id}>
        <h2>{vendor.name} {vendor.isMarketplaceOwned ? <span className="bank-status bank-status-ok"><span aria-hidden="true">🏪</span>Marketplace-owned store</span> : <BankStatusBadge status={vendorBankStatus(vendor)} />}{vendor.hideEarningsTab && <span style={{ marginLeft: 10, fontSize: 13, padding: "2px 10px", borderRadius: 999, background: "#fef3f2", color: "#b42318", verticalAlign: "middle" }}>Earnings hidden</span>}</h2>
        <p>{vendor.description}</p>
        <p>{vendor.user.name} · {vendor.user.email} · {vendor.isApproved ? "Approved" : "Pending review"}</p>
        <details>
          <summary>Vendor profile contact details</summary>
          <p>{[vendor.user.firstName, vendor.user.lastName].filter(Boolean).join(" ") || vendor.user.name} · Mobile: {vendor.user.phone || "Not provided"}</p>
          <p>{[vendor.addressLine, vendor.addressLine2, vendor.city, vendor.state, vendor.postalCode, vendor.country].filter(Boolean).join(", ") || "No shop location provided"}</p>
          {vendor.user.about && <p>Private account about: {vendor.user.about}</p>}
        </details>
        <p>{[vendor.city, vendor.state, vendor.country].filter(Boolean).join(", ")} · {vendor._count.products} products</p>
        {vendor.isMarketplaceOwned ? <p>Payments go directly to the GramerBazaar Stripe and PayPal accounts. No vendor payout account is needed and no vendor payouts are created. Card, PayPal, Venmo and Pay Later are offered for this store&apos;s products.</p> : <>
        <p>Stripe Connect {vendor.stripeAccountStatus ?? (vendor.stripeAccountId ? "Status awaiting synchronization" : "Not connected")} · charges {vendor.stripeChargesEnabled ? "enabled" : "disabled"} · payouts {vendor.stripePayoutsEnabled ? "enabled" : "disabled"} · details {vendor.stripeDetailsSubmitted ? "submitted" : "incomplete"}{vendor.stripeStatusSyncedAt ? ` · synced ${vendor.stripeStatusSyncedAt.toLocaleString()}` : ""}</p>
        <p>PayPal {vendor.paypalEmail ? `${vendor.paypalEmail} · ${vendor.paypalVerifiedAt ? `verified ${vendor.paypalVerifiedAt.toLocaleDateString()} — PayPal, Venmo and Pay Later offered for this seller` : "not verified — PayPal checkout hidden for this seller"}` : "not added — PayPal checkout hidden for this seller"}{vendor.venmoUsername ? ` · Venmo @${vendor.venmoUsername}` : ""}</p>
        </>}
        <AdminVendorEarningsAccess vendorId={vendor.id} vendorName={vendor.name} hidden={vendor.hideEarningsTab} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link className="button-outline" href={`/admin/database/${vendor.userId}`}>View profile</Link>
          <AdminVendorAction vendorId={vendor.id} approved={vendor.isApproved} />
          {vendor.paypalEmail && !vendor.isMarketplaceOwned && <AdminVendorPayPalVerification vendorId={vendor.id} verified={Boolean(vendor.paypalVerifiedAt)} paypalEmail={vendor.paypalEmail} />}
        </div>
      </article>)}</div>}
  </main>;
}
