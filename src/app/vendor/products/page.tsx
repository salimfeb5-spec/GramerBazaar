import { VendorProductActions } from "@/components/VendorProductActions";
import { productStatusLabels } from "@/lib/product-status";
import { PortalNavigation } from "@/components/PortalNavigation";
import { formatCurrency } from "@/lib/currency";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import Link from "next/link";
import { getT } from "@/lib/i18n/server";

export default async function VendorProductsPage() {
  const t = await getT();
  const { vendor } = await requireVendor();
  const products = await prisma.product.findMany({
    where: { vendorId: vendor.id },
    select: { id: true, name: true, price: true, stock: true, isApproved: true, approvalStatus: true, rejectionReason: true, isActive: true, status: true, sku: true, stockAlertLevel: true, createdAt: true },
    orderBy: { createdAt: "desc" }
  });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller studio")}</span>
    <h1>{t("Products")}</h1>
    <PortalNavigation type="vendor" />
    {!vendor.isApproved && <div className="notice">{t("Your seller profile must be approved before adding products.")}</div>}
    {vendor.isApproved && <p><Link className="button-primary" href="/vendor/products/new">{t("Add product")}</Link></p>}
    {!products.length ? <div className="empty-state">{t("Your product catalog is ready when you are.")}</div> :
      <div className="portal-grid">{products.map((product) => <article className="portal-card" key={product.id}>
        <h2>{product.name}</h2>
        <p>{product.approvalStatus === "PENDING" ? t("Awaiting admin approval") : product.approvalStatus === "REJECTED" ? t("Rejected") : productStatusLabels[product.status]} · {t.num(product.stock)}{" "}{t("in stock")}</p>
        {product.rejectionReason && <p>{t("Admin feedback:")}{" "}{product.rejectionReason}</p>}
        {product.sku && <p>{t("SKU:")}{" "}{product.sku}</p>}
        {product.stock <= product.stockAlertLevel && product.status === "ACTIVE" && <p className="inventory-alert">{t("Low inventory — restock soon")}</p>}
        <strong>{t.money(Number(product.price))}</strong>
        {vendor.isApproved && <VendorProductActions productId={product.id} active={product.isActive} status={product.status} approved={product.isApproved} />}
      </article>)}</div>}
  </main>;
}
