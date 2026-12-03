import Link from "next/link";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { PortalNavigation } from "@/components/PortalNavigation";
import { VendorApplication } from "@/components/VendorApplication";
import { NotificationsList } from "@/components/NotificationsList";
import { VendorAffiliateSettings } from "@/components/VendorAffiliateSettings";
import { vendorShippingAddressMissingFields } from "@/lib/vendor-shipping-address";
import { BankAccountConnect } from "@/components/BankAccountConnect";
import { BankStatusBadge } from "@/components/BankStatusBadge";
import { vendorBankStatus } from "@/lib/bank-account-status";
import { isAdminRole } from "@/lib/admin-roles";
import { getT } from "@/lib/i18n/server";

export default async function VendorPage({ searchParams }: { searchParams: Promise<{ earnings?: string }> }) {
  const t = await getT();
  const session = await auth();
  const { earnings } = await searchParams;
  if (!session?.user?.id) return <main className="subpage"><h1>{t("Make a little room for your shop.")}</h1><p className="subpage-lead">{t("Create an account or sign in, then apply to sell your work and local finds on GramerBazaar.")}</p><div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}><Link className="button-primary" href="/vendor/join">{t("Open your shop & add a product")}</Link><Link className="button-outline" href="/vendor/register">{t("Register as a vendor")}</Link></div><p><Link href="/login?callbackUrl=/vendor">{t("Already have an account? Sign in")}</Link></p></main>;
  if (isAdminRole(session.user.role)) return <main className="subpage"><h1>{t("Admin account")}</h1><p className="subpage-lead">{t("You already have administrator access.")}</p><Link className="button-primary" href="/admin">{t("Open admin panel")}</Link></main>;
  if (session.user.role === "AFFILIATE") return <main className="subpage"><h1>{t("Seller access required")}</h1><p>{t("Affiliate accounts cannot manage seller profiles.")}</p><Link className="button-outline" href="/affiliate">{t("Affiliate account")}</Link></main>;

  const vendor = await prisma.vendor.findUnique({
    where: { userId: session.user.id },
    select: { id: true, name: true, isApproved: true, hideEarningsTab: true, stripeAccountId: true, stripePayoutsEnabled: true, affiliateProgramEnabled: true, affiliateCommissionPercent: true, addressLine: true, city: true, state: true, postalCode: true, countryCode: true }
  });
  if (!vendor) {
    const account = await prisma.user.findUnique({ where: { id: session.user.id }, select: { passwordHash: true, emailVerified: true, registrationCountry: true, registrationState: true, registrationDistrict: true } });
    if (!account) throw new Error("Vendor applicant account was not found.");
    if (account.passwordHash && !account.emailVerified) return <main className="subpage"><h1>{t("Verify your email to apply")}</h1><p className="notice">{t("Your email must be verified before applying to sell.")}{" "}<Link href="/verify-email">{t("Request a verification email")}</Link>{" "}{t("or contact support if email delivery is unavailable.")}</p></main>;
    return <main className="subpage"><span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("For independent shops")}</span><h1>{t("Your shop belongs here.")}</h1><p className="subpage-lead">{t("Join a thoughtful marketplace built to help local makers and small businesses find their people.")}</p><div style={{ marginTop: 25 }}><VendorApplication initialCountry={account.registrationCountry ?? undefined} initialState={account.registrationState ?? undefined} initialDistrict={account.registrationDistrict ?? undefined} /></div></main>;
  }

  const missingAddressFields = vendorShippingAddressMissingFields(vendor);
  const [totalProducts, pendingProducts, activeProducts, ordersReceived, revenue, notifications, paidShippingProducts] = await Promise.all([
    prisma.product.count({ where: { vendorId: vendor.id } }),
    prisma.product.count({ where: { vendorId: vendor.id, approvalStatus: "PENDING" } }),
    prisma.product.count({ where: { vendorId: vendor.id, approvalStatus: "APPROVED", isActive: true, status: "ACTIVE" } }),
    prisma.order.count({ where: { items: { some: { vendorId: vendor.id } } } }),
    // Earnings hidden by an admin: do not load or show revenue.
    vendor.hideEarningsTab ? null : prisma.orderItem.aggregate({ where: { vendorId: vendor.id, order: { paymentStatus: "PAID" } }, _sum: { vendorEarnings: true } }),
    prisma.notification.findMany({
      where: { userId: session.user.id },
      select: { id: true, orderId: true, title: true, message: true, type: true, isRead: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 5
    }),
    prisma.product.count({ where: { vendorId: vendor.id, shippingIncluded: false } })
  ]);
  const unreadNotifications = notifications.filter((notification) => !notification.isRead).length;

  return <main className="subpage">
    {missingAddressFields.length > 0 && (
      <div role="alert" style={{ padding: "1rem 1.2rem", borderRadius: "0.6rem", border: "2px solid #b42318", background: "#fef3f2", color: "#7a271a", margin: "0 0 20px" }}>
        <strong style={{ fontSize: "1.05rem" }}>{t("⚠ Your shipping address is incomplete. Customers cannot purchase products that require shipping.")}</strong>
        <p style={{ margin: "0.6rem 0 0.2rem", fontWeight: 600 }}>{t("Missing:")}</p>
        <ul style={{ margin: "0 0 0.8rem", paddingLeft: "1.2rem" }}>
          {missingAddressFields.map((field) => <li key={field}>{field}</li>)}
        </ul>
        {paidShippingProducts > 0 && <p style={{ margin: "0 0 0.8rem" }}>{t("This affects")}{" "}{t.num(paidShippingProducts)}{" "}{t("of your product")}{paidShippingProducts === 1 ? "" : "s"}{" "}{t("without \"Shipping Cost Included\".")}</p>}
        <Link className="button-primary" href="/vendor/profile#shipping-address">{t("Update Shipping Address")}</Link>
      </div>
    )}
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller studio")}</span>
    <h1>{t("Welcome,")}{" "}{vendor.name}</h1>
    <p className="subpage-lead">{vendor.isApproved ? t("Your dashboard at a glance.") : t("Your seller account is awaiting approval. You can prepare your shop while we review your application.")}</p>
    <PortalNavigation type="vendor" />
    {!vendor.hideEarningsTab && (vendorBankStatus(vendor) === "CONNECTED"
      ? <p className="bank-status-line"><BankStatusBadge status="CONNECTED" /></p>
      : <BankAccountConnect variant="dashboard" status={vendorBankStatus(vendor)} />)}
    {earnings === "hidden" && vendor.hideEarningsTab && <p className="notice" role="alert"><strong>{t("Access denied.")}</strong>{" "}{t("Earnings and payout information is not available for this account. Contact GramerBazaar support if you need payout details.")}</p>}
    {session.user.role === "VENDOR" && <VendorAffiliateSettings initialEnabled={vendor.affiliateProgramEnabled} initialPercent={Number(vendor.affiliateCommissionPercent)} />}
    <section className="portal-stat vendor-dashboard-stats" aria-label={t("Vendor dashboard summary")}>
      <div className="stat-box"><strong>{t.num(totalProducts)}</strong><span>{t("Total products")}</span></div>
      <div className="stat-box"><strong>{t.num(pendingProducts)}</strong><span>{t("Pending approval")}</span></div>
      <div className="stat-box"><strong>{t.num(activeProducts)}</strong><span>{t("Active products")}</span></div>
      <div className="stat-box"><strong>{t.num(ordersReceived)}</strong><span>{t("Orders received")}</span></div>
      {revenue && <div className="stat-box"><strong>{t.money(Number(revenue._sum.vendorEarnings ?? 0))}</strong><span>{t("Revenue from paid orders")}</span></div>}
    </section>
    <section className="vendor-quick-actions" aria-label={t("Quick actions")}>
      <h2>{t("Quick actions")}</h2>
      <div className="portal-grid">
        <Link className="portal-card" href="/vendor/products/new"><h3>{t("Add product")}</h3><p>{t("Create a listing for your shop.")}</p></Link>
        <Link className="portal-card" href="/vendor/products"><h3>{t("Manage products")}</h3><p>{t("Review inventory and listing status.")}</p></Link>
        <Link className="portal-card" href="/vendor/orders"><h3>{t("Orders")}</h3><p>{t("View orders that include your products.")}</p></Link>
        <Link className="portal-card" href="/vendor/returns"><h3>{t("Returns")}</h3><p>{t("Review return and replacement requests.")}</p></Link>
        <Link className="portal-card" href="/vendor/profile"><h3>{t("Profile")}</h3><p>{t("Update your account and shop details.")}</p></Link>
      </div>
    </section>
    <section className="vendor-dashboard-notifications">
      <div className="vendor-dashboard-section-heading"><h2>{t("Notifications")}</h2><Link href="/vendor/notifications">{t("View all")}{unreadNotifications ? ` · ${unreadNotifications} unread` : ""}</Link></div>
      <NotificationsList audience="vendor" notifications={notifications.map((notification) => ({ ...notification, createdAt: notification.createdAt.toISOString() }))} />
    </section>
  </main>;
}
