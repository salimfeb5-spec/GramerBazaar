import Image from "next/image";
import { AdminAction } from "@/components/AdminAction";
import { AdminProductReview } from "@/components/AdminProductReview";
import { AdminProductEditForm, type AdminEditableProduct } from "@/components/AdminProductEditForm";
import { variantAttributes } from "@/lib/product-variants";
import { AdminProductBulkActions } from "@/components/AdminProductBulkActions";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { productDescriptionHtml, productDescriptionText, sanitizeProductDescription } from "@/lib/rich-text";

export default async function AdminProductsPage() {
  await requireAdmin();
  const [pendingProducts, reviewedProducts, categories] = await Promise.all([
    prisma.product.findMany({
      where: { vendorId: { not: null }, approvalStatus: "PENDING" },
      select: {
        id: true,
        name: true,
        description: true,
        image: true,
        video: true,
        images: true,
        variants: true,
        price: true,
        compareAt: true,
        vendorPrice: true,
        stock: true,
        status: true,
        sku: true,
        brand: true,
        tags: true,
        categoryId: true,
        itemLength: true,
        itemWidth: true,
        itemHeight: true,
        shippingLength: true,
        shippingWidth: true,
        shippingHeight: true,
        shippingWeight: true,
        isActive: true,
        approvalStatus: true,
        adminModifiedAt: true,
        adminModifiedBy: { select: { name: true, email: true } },
        contactInfoMatches: true,
        adultContentMatches: true,
        imageModerationStatus: true,
        createdAt: true,
        vendor: { select: { name: true } },
        category: { select: { name: true } },
        productVariants: { select: { size: true, color: true, attributes: true, sku: true, priceAdjustment: true, stock: true }, orderBy: [{ size: "asc" }, { color: "asc" }] }
      },
      orderBy: { createdAt: "asc" }
    }),
    prisma.product.findMany({
      where: { vendorId: { not: null }, approvalStatus: { in: ["APPROVED", "REJECTED"] } },
      select: {
        id: true,
        name: true,
        price: true,
        isApproved: true,
        isActive: true,
        isFeatured: true,
        approvalStatus: true,
        rejectionReason: true,
        reviewedAt: true,
        adminModifiedAt: true,
        adminModifiedBy: { select: { name: true, email: true } },
        createdAt: true,
        vendor: { select: { name: true } },
        category: { select: { name: true } },
        cjLink: { select: { id: true } }
      },
      orderBy: [{ reviewedAt: "desc" }, { createdAt: "desc" }],
      take: 100
    }),
    prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } })
  ]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Marketplace operations</span>
    <h1>Product approvals</h1>
    <PortalNavigation type="admin" />
    <p className="subpage-lead">{pendingProducts.length} vendor {pendingProducts.length === 1 ? "product is" : "products are"} waiting for review.</p>
    {!pendingProducts.length ? <div className="empty-state">There are no products awaiting approval.</div> :
      <AdminProductBulkActions productIds={pendingProducts.map((product) => product.id)}>{pendingProducts.map((product) => {
        const editableProduct: AdminEditableProduct = {
          id: product.id,
          name: product.name,
          categoryId: product.categoryId,
          description: sanitizeProductDescription(product.description),
          image: product.image,
          images: product.images,
          price: String(product.price),
          compareAt: product.compareAt === null ? "" : String(product.compareAt),
          sku: product.sku ?? "",
          brand: product.brand ?? "",
          shippingWeight: product.shippingWeight === null ? "" : String(product.shippingWeight),
          itemLength: product.itemLength === null ? "" : String(product.itemLength),
          itemWidth: product.itemWidth === null ? "" : String(product.itemWidth),
          itemHeight: product.itemHeight === null ? "" : String(product.itemHeight),
          shippingLength: product.shippingLength === null ? "" : String(product.shippingLength),
          shippingWidth: product.shippingWidth === null ? "" : String(product.shippingWidth),
          shippingHeight: product.shippingHeight === null ? "" : String(product.shippingHeight),
          stock: product.stock,
          status: product.status,
          tags: product.tags,
          variants: product.productVariants.map((variant) => ({
            attributes: variantAttributes(variant),
            stock: String(variant.stock),
            sku: variant.sku ?? "",
            priceAdjustment: variant.priceAdjustment === null ? "" : String(variant.priceAdjustment)
          }))
        };
        return <article className={`portal-card admin-product-card${product.contactInfoMatches.length ? " has-contact-warning" : ""}${product.adultContentMatches.length ? " has-adult-warning" : ""}`} key={product.id}>
        <label className="admin-product-select"><input type="checkbox" name="pending-product-select" value={product.id} /> Select</label>
        <Image className="admin-product-image" src={product.image} alt={product.name} width={240} height={180} unoptimized />
        <div className="admin-product-summary">
          <h2><span className={product.contactInfoMatches.length || product.adultContentMatches.length ? "admin-moderation-highlight" : undefined}>{product.name}</span></h2>
          <p>{product.vendor?.name ?? "Vendor"} · {product.category.name} · Submitted {product.createdAt.toLocaleDateString()}</p>
          <p>Awaiting Admin Approval · {product.stock} in stock · Listing {formatCurrency(Number(product.price))}{product.vendorPrice !== null ? ` · Vendor price ${formatCurrency(Number(product.vendorPrice))}` : ""}</p>
          {product.adminModifiedAt && <p>Last modified by Admin {product.adminModifiedBy?.name ?? product.adminModifiedBy?.email ?? "Admin"} · {product.adminModifiedAt.toLocaleString()}</p>}
          {(product.contactInfoMatches.length > 0 || product.adultContentMatches.length > 0) && <p className="admin-moderation-highlight" style={{ whiteSpace: "pre-line" }}>{productDescriptionText(product.description)}</p>}
        </div>
        {product.contactInfoMatches.length > 0 && <aside className="admin-moderation-warning" role="note"><h3>🚨 Contact Information Detected</h3><ul>{product.contactInfoMatches.map((match) => <li key={match}>{match}</li>)}</ul></aside>}
        {product.adultContentMatches.length > 0 && <aside className="admin-moderation-warning" role="note"><h3>🚨 Adult Content Warning</h3><p>Detected words: {product.adultContentMatches.join(", ")}</p></aside>}
        <details className="admin-product-details">
          <summary className="button-outline">View Details</summary>
          <div className="admin-product-detail-body">
            <div className="product-description" dangerouslySetInnerHTML={{ __html: productDescriptionHtml(product.description) }} />
            {product.sku && <p>SKU: {product.sku}</p>}
            {product.variants.length > 0 && <p>Options: {product.variants.join(", ")}</p>}
            {(product.itemLength || product.itemWidth || product.itemHeight) && <p>Item dimensions: {[product.itemLength, product.itemWidth, product.itemHeight].map((value) => value?.toString() ?? "—").join(" × ")} cm</p>}
            {(product.shippingLength || product.shippingWidth || product.shippingHeight) && <p>Package dimensions: {[product.shippingLength, product.shippingWidth, product.shippingHeight].map((value) => value?.toString() ?? "—").join(" × ")} cm</p>}
            {product.shippingWeight && <p>Package weight: {product.shippingWeight.toString()} g</p>}
            <div className="admin-product-gallery">{product.images.map((image, index) => <Image key={`${product.id}-${index}`} src={image} alt={`${product.name} image ${index + 1}`} width={160} height={120} unoptimized />)}</div>
            {product.video && <video controls preload="metadata" src={product.video}>Video preview</video>}
          </div>
        </details>
        <details className="admin-product-edit">
          <summary className="button-outline">Edit Product</summary>
          <AdminProductEditForm product={editableProduct} categories={categories} />
        </details>
        <AdminProductReview productId={product.id} approvalStatus={product.approvalStatus} />
      </article>;
      })}</AdminProductBulkActions>}
    <h2 style={{ marginTop: 32 }}>Recently reviewed</h2>
    {!reviewedProducts.length ? <div className="empty-state">Reviewed vendor products will appear here.</div> :
      <div className="admin-product-queue">{reviewedProducts.map((product) => <article className="portal-card admin-product-card" key={product.id}>
        <div className="admin-product-summary">
          <h2>{product.name}</h2>
          <p>{product.vendor?.name ?? "Vendor"} · Source: {product.cjLink ? "CJ Dropshipping" : "Local Vendor"} · {product.category.name} · Submitted {product.createdAt.toLocaleDateString()}</p>
          <p>{product.approvalStatus === "APPROVED" ? "Approved" : "Rejected"} · {product.isActive ? "Published" : "Hidden"} · {formatCurrency(Number(product.price))}</p>
          {product.adminModifiedAt && <p>Last modified by Admin {product.adminModifiedBy?.name ?? product.adminModifiedBy?.email ?? "Admin"} · {product.adminModifiedAt.toLocaleString()}</p>}
          {product.rejectionReason && <p>Reason: {product.rejectionReason}</p>}
        </div>
        <AdminProductReview productId={product.id} approvalStatus={product.approvalStatus} />
        {product.approvalStatus === "APPROVED" && <AdminAction endpoint={`/api/admin/products/${product.id}`} label={product.isFeatured ? "Remove from featured" : "Feature product"} update={{ featured: !product.isFeatured }} />}
      </article>)}</div>}
  </main>;
}
