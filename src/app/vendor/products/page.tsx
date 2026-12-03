import { VendorProductActions } from "@/components/VendorProductActions";
import { productStatusLabels } from "@/lib/product-status";
import { PortalNavigation } from "@/components/PortalNavigation";
import { formatCurrency } from "@/lib/currency";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import Link from "next/link";

export default async function VendorProductsPage() {
  const { vendor } = await requireVendor();
  const products = await prisma.product.findMany({
    where: { vendorId: vendor.id },
    select: { id: true, name: true, price: true, stock: true, isApproved: true, approvalStatus: true, rejectionReason: true, isActive: true, status: true, sku: true, stockAlertLevel: true, createdAt: true },
    orderBy: { createdAt: "desc" }
  });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Seller studio</span>
    <h1>Products</h1>
    <PortalNavigation type="vendor" />
    {!vendor.isApproved && <div className="notice">Your seller profile must be approved before adding products.</div>}
    {vendor.isApproved && <p><Link className="button-primary" href="/vendor/products/new">Add product</Link></p>}
    {!products.length ? <div className="empty-state">Your product catalog is ready when you are.</div> :
      <div className="portal-grid">{products.map((product) => <article className="portal-card" key={product.id}>
        <h2>{product.name}</h2>
        <p>{product.approvalStatus === "PENDING" ? "Awaiting admin approval" : product.approvalStatus === "REJECTED" ? "Rejected" : productStatusLabels[product.status]} · {product.stock} in stock</p>
        {product.rejectionReason && <p>Admin feedback: {product.rejectionReason}</p>}
        {product.sku && <p>SKU: {product.sku}</p>}
        {product.stock <= product.stockAlertLevel && product.status === "ACTIVE" && <p className="inventory-alert">Low inventory — restock soon</p>}
        <strong>{formatCurrency(Number(product.price))}</strong>
        {vendor.isApproved && <VendorProductActions productId={product.id} active={product.isActive} status={product.status} approved={product.isApproved} />}
      </article>)}</div>}
  </main>;
}
