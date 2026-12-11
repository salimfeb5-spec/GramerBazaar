import Link from "next/link";
import { AdminVendorAction } from "@/components/AdminVendorAction";
import { AdminOrderAction } from "@/components/AdminOrderAction";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { PortalNavigation } from "@/components/PortalNavigation";
import { isAdminRole, isOwnerRole } from "@/lib/admin-roles";
import { adminNavFor } from "@/lib/admin-nav";
import { AdminDashboardSections } from "@/components/AdminNavMenu";
import { getT } from "@/lib/i18n/server";

export default async function AdminPage() {
  const t = await getT();
  const session = await auth();
  if (!session?.user?.id) return <main className="subpage"><h1>{t("Admin panel")}</h1><p className="subpage-lead">{t("Sign in with an administrator account to manage the Bazaar.")}</p><Link className="button-primary" href="/admin/login">{t("Admin sign in")}</Link></main>;
  if (!isAdminRole(session.user.role)) return <main className="subpage"><h1>{t("Admin access required")}</h1><p className="subpage-lead">{t("This area is only available to Bazaar administrators.")}</p><Link className="button-outline" href="/account">{t("Back to your account")}</Link></main>;

  const [customers, vendors, products, orders, applications, recentOrders, sellerStats, soldProducts, paidSales, heldFunds, pendingPayouts, completedPayouts, openDisputes, refunds, deliveryRefunds, recoveryBalances, failedReversals, failedDeliveryReversals, failedPayouts, chargebacks, failedBankPayouts] = await Promise.all([
    prisma.user.count({ where: { role: "CUSTOMER" } }),
    prisma.vendor.count(),
    prisma.product.count(),
    prisma.order.count(),
    prisma.vendor.findMany({ include: { user: { select: { email: true, name: true } } }, orderBy: { createdAt: "desc" } }),
    prisma.order.findMany({ orderBy: { createdAt: "desc" }, take: 10, include: { user: { select: { name: true, email: true } } } }),
    prisma.vendor.findMany({ where: { isApproved: true }, select: { id: true, name: true, country: true, _count: { select: { products: true } } }, take: 500 }),
    prisma.product.count({ where: { status: "SOLD", isApproved: true } }),
    prisma.orderItem.groupBy({
      by: ["productId"],
      where: { order: { paymentStatus: "PAID" } },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: "desc" } },
      take: 5
    }),
    prisma.vendorPayout.aggregate({ where: { status: "HELD" }, _sum: { amount: true } }),
    prisma.vendorPayout.count({ where: { status: { in: ["HELD", "READY", "FAILED", "WALLET_ERROR"] } } }),
    prisma.vendorPayout.aggregate({ where: { status: { in: ["TRANSFERRED", "PARTIALLY_REVERSED", "REVERSED"] } }, _sum: { amount: true } }),
    prisma.deliveryDispute.count({ where: { status: { in: ["OPEN", "MANUAL_REVIEW", "UNDER_REVIEW", "REFUND_APPROVED", "CARRIER_LOSS"] } } }),
    prisma.stripeRefundRecord.aggregate({ where: { status: "succeeded" }, _sum: { amount: true } }),
    prisma.deliveryDisputeRefund.aggregate({ where: { status: "succeeded" }, _sum: { amount: true } }),
    prisma.vendorWallet.aggregate({ _sum: { recoveryBalance: true } }),
    prisma.stripeRefundRecord.count({ where: { transferReversalStatus: "FAILED" } }),
    prisma.deliveryDisputeRefundAllocation.count({ where: { reversalStatus: "FAILED" } }),
    prisma.vendorPayout.count({ where: { status: { in: ["FAILED", "WALLET_ERROR"] } } }),
    Promise.all([
      prisma.stripeChargeDispute.count({ where: { status: { notIn: ["won", "lost", "warning_closed"] } } }),
      prisma.payPalDispute.count({ where: { status: { not: "RESOLVED" } } })
    ]).then(([stripe, paypal]) => stripe + paypal),
    prisma.stripeBankPayout.count({ where: { status: "failed" } })
  ]);
  const sellerCountries = sellerStats.reduce((counts, vendor) => {
    counts.set(vendor.country, (counts.get(vendor.country) ?? 0) + 1);
    return counts;
  }, new Map<string, number>());
  const topVendors = [...sellerStats].sort((a, b) => b._count.products - a._count.products).slice(0, 5);
  const topProducts = paidSales.length ? await prisma.product.findMany({
    where: { id: { in: paidSales.map((sale) => sale.productId) } },
    select: { id: true, name: true, vendor: { select: { name: true } } }
  }) : [];
  const pendingProductApprovals = await prisma.product.count({
    where: { vendorId: { not: null }, approvalStatus: "PENDING" }
  });
  const openSupportTickets = await prisma.supportTicket.count({ where: { status: { notIn: ["RESOLVED", "CLOSED"] } } });
  const topProductById = new Map(topProducts.map((product) => [product.id, product]));
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Admin overview")}</h1>
    <PortalNavigation type="admin" />
    <p className="subpage-lead">{t("Review seller applications and monitor the Bazaar.")}</p>
    <AdminDashboardSections groups={adminNavFor(isOwnerRole(session.user.role))} />
    <h2 className="admin-stats-title">{t("Marketplace at a glance")}</h2>
    <div className="portal-grid">
      {[["Customers", customers], ["Sellers", vendors], ["Products", products], ["Orders", orders]].map(([label, count]) => <div className="portal-card" key={label}><p>{label}</p><strong style={{ fontSize: 24 }}>{count}</strong></div>)}
    </div>
    <Link className="portal-card admin-approval-link" href="/admin/products"><p>{t("Products awaiting approval")}</p><strong>{t.num(pendingProductApprovals)}</strong><span>{t("Open product review queue →")}</span></Link>
    <Link className="portal-card admin-approval-link" href="/admin/support"><p>{t("Open support tickets")}</p><strong>{t.num(openSupportTickets)}</strong><span>{t("Open Support Center →")}</span></Link>
    <div className="portal-grid">
      <article className="portal-card"><p>{t("Held marketplace funds")}</p><strong>{t.money(Number(heldFunds._sum.amount ?? 0))}</strong><small>{t.num(pendingPayouts)}{" "}{t("held / ready / failed payout records")}</small></article>
      <article className="portal-card"><p>{t("Completed transfers")}</p><strong>{t.money(Number(completedPayouts._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Refunds issued")}</p><strong>{t.money(Number(refunds._sum.amount ?? 0) + Number(deliveryRefunds._sum.amount ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Open delivery disputes")}</p><strong>{t.num(openDisputes)}</strong></article>
      <article className="portal-card"><p>{t("Vendor recovery balances")}</p><strong>{t.money(Number(recoveryBalances._sum.recoveryBalance ?? 0))}</strong></article>
      <article className="portal-card"><p>{t("Failed transfer reversals")}</p><strong>{t.num(failedReversals + failedDeliveryReversals)}</strong></article>
      <article className="portal-card"><p>{t("Failed / wallet-error transfers")}</p><strong>{t.num(failedPayouts)}</strong></article>
      <article className="portal-card"><p>{t("Active chargebacks & payment disputes")}</p><strong><a href="/admin/payment-disputes">{t.num(chargebacks)}</a></strong></article>
      <article className="portal-card"><p>{t("Failed bank payouts")}</p><strong>{t.num(failedBankPayouts)}</strong></article>
    </div>
    <div className="portal-grid admin-insight-grid">
      <article className="portal-card"><h2>{t("Vendor countries")}</h2>{[...sellerCountries].sort((a, b) => b[1] - a[1]).map(([country, count]) => <p key={country}>{country} · {t.num(count)}</p>)}</article>
      <article className="portal-card"><h2>{t("Sold products")}</h2><strong>{t.num(soldProducts)}</strong><p>{t("Approved listings marked sold and still visible in stores.")}</p></article>
      <article className="portal-card"><h2>{t("Top vendors")}</h2>{topVendors.map((vendor) => <p key={vendor.id}>{vendor.name} · {t.num(vendor._count.products)}{" "}{t("products")}</p>)}</article>
      <article className="portal-card"><h2>{t("Top products")}</h2>{paidSales.map((sale) => {
        const product = topProductById.get(sale.productId);
        return product ? <p key={sale.productId}>{product.name} · {t.num(sale._sum.quantity ?? 0)}{" "}{t("sold")}{product.vendor?.name ? ` · ${product.vendor.name}` : ""}</p> : null;
      })}</article>
    </div>
    <h2 style={{ marginTop: 32 }}>{t("Seller applications")}</h2>
    {!applications.length ? <div className="empty-state">{t("No seller applications yet.")}</div> : <div style={{ display: "grid", gap: 12, marginTop: 15 }}>{applications.map((vendor) => <article className="portal-card" key={vendor.id} style={{ display: "flex", gap: 18, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
      <div><h2>{vendor.name}</h2><p>{vendor.description}</p><span style={{ color: "#7a857c", fontSize: 10 }}>{vendor.user.name} · {vendor.user.email} · {vendor.isApproved ? t("Approved") : t("Pending review")}</span></div>
      <AdminVendorAction vendorId={vendor.id} approved={vendor.isApproved} />
    </article>)}</div>}
    <h2 style={{ marginTop: 32 }}>{t("Recent orders")}</h2>
    {!recentOrders.length ? <div className="empty-state">{t("No customer orders yet.")}</div> : <div style={{ display: "grid", gap: 12, marginTop: 15 }}>{recentOrders.map((order) => <article className="portal-card" key={order.id} style={{ display: "flex", gap: 18, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
      <div><h2>{order.orderNumber}</h2><p>{order.user.name ?? order.user.email} · {t.date(order.createdAt, { year: "numeric", month: "numeric", day: "numeric" })} · {t.money(Number(order.total))}</p><span style={{ fontSize: 10, color: "var(--primary-dark)" }}>{t.status(order.status, order.status.replaceAll("_", " "))}</span></div>
      <AdminOrderAction orderId={order.id} status={order.status} />
    </article>)}</div>}
  </main>;
}
