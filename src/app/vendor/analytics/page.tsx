import { PortalNavigation } from "@/components/PortalNavigation";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { getT } from "@/lib/i18n/server";

export default async function VendorAnalyticsPage() {
  const t = await getT();
  const { vendor } = await requireVendor();
  const items = await prisma.orderItem.findMany({
    where: { vendorId: vendor.id },
    include: { order: { select: { status: true, paymentStatus: true, createdAt: true } } },
    orderBy: { order: { createdAt: "desc" } },
    take: 500
  });
  const units = items.reduce((sum, item) => sum + item.quantity, 0);
  const paidSales = items.filter((item) => item.order.paymentStatus === "PAID")
    .reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0);
  const orders = new Set(items.map((item) => item.orderId)).size;
  const topProducts = new Map<string, number>();
  for (const item of items) topProducts.set(item.productName, (topProducts.get(item.productName) ?? 0) + item.quantity);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller studio")}</span>
    <h1>{t("Analytics")}</h1>
    <PortalNavigation type="vendor" />
    <div className="portal-grid">
      <article className="portal-card"><p>{t("Orders with your products")}</p><strong>{t.num(orders)}</strong></article>
      <article className="portal-card"><p>{t("Units sold")}</p><strong>{t.num(units)}</strong></article>
      <article className="portal-card"><p>{t("Paid sales")}</p><strong>{t.money(paidSales)}</strong></article>
    </div>
    <h2 style={{ marginTop: 28 }}>{t("Top products by units ordered")}</h2>
    {!topProducts.size ? <div className="empty-state">{t("Product analytics will appear after your first order.")}</div> : <div className="portal-grid">
      {[...topProducts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, count]) => <article className="portal-card" key={name}><h2>{name}</h2><p>{t.num(count)}{" "}{t("units")}</p></article>)}
    </div>}
  </main>;
}
