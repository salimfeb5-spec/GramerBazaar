import Link from "next/link";
import { VendorProductForm } from "@/components/VendorProductForm";
import { getCommissionRate } from "@/lib/commission";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { vendorShippingAddressMissingFields } from "@/lib/vendor-shipping-address";

export const dynamic = "force-dynamic";

export default async function NewVendorProductPage() {
  const { vendor } = await requireVendor();
  const [categories, commissionRate, productCount] = await Promise.all([
    prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    getCommissionRate(),
    prisma.product.count({ where: { vendorId: vendor.id } })
  ]);
  const firstProduct = productCount === 0;
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Seller studio</span>
    <h1>{firstProduct ? "List your first product" : "Add product"}</h1>
    {firstProduct
      ? <div className="notice" role="status" style={{ margin: "0 0 16px" }}><strong>Welcome! Start by listing your first product.</strong></div>
      : <p className="subpage-lead">Create a new product listing for your shop.</p>}
    {!vendor.isApproved && <p className="notice">Your shop is under review. Products you add now are saved as Pending Approval and go live once our team approves your shop and the listing.</p>}
    <p><Link href="/vendor">← Vendor Dashboard</Link> · <Link href="/vendor/products">Manage products</Link></p>
    <VendorProductForm categories={categories} commissionRate={commissionRate} shippingAddressProblems={vendorShippingAddressMissingFields(vendor)} />
  </main>;
}
