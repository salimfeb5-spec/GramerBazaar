import { listSubcategories } from "@/lib/subcategories";
import Image from "next/image";
import { AdminProductReview } from "@/components/AdminProductReview";
import { AdminProductEditForm, type AdminEditableProduct } from "@/components/AdminProductEditForm";
import { variantAttributes } from "@/lib/product-variants";
import { AdminProductBulkActions } from "@/components/AdminProductBulkActions";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { productDescriptionHtml, productDescriptionText, sanitizeProductDescription } from "@/lib/rich-text";
import { getT } from "@/lib/i18n/server";

export default async function AdminProductsPage() {
  const t = await getT();
  await requireAdmin();
  const [pendingProducts, reviewedProducts, categories, subcategories] = await Promise.all([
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
        subcategoryId: true,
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
        dropshippingBdLink: { select: { costPrice: true } },
        resellapiLink: { select: { costPrice: true } },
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
        cjLink: { select: { id: true } },
        dropbazarLink: { select: { id: true } }
      },
      orderBy: [{ reviewedAt: "desc" }, { createdAt: "desc" }],
      take: 100
    }),
    prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    listSubcategories(prisma)
  ]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Product approvals")}</h1>
    <PortalNavigation type="admin" />
    <p className="subpage-lead">{t.num(pendingProducts.length)}{" "}{t("vendor")}{" "}{pendingProducts.length === 1 ? t("product is") : t("products are")}{" "}{t("waiting for review.")}</p>
    {!pendingProducts.length ? <div className="empty-state">{t("There are no products awaiting approval.")}</div> :
      <AdminProductBulkActions productIds={pendingProducts.map((product) => product.id)}>{pendingProducts.map((product) => {
        const editableProduct: AdminEditableProduct = {
          id: product.id,
          name: product.name,
          categoryId: product.categoryId,
          subcategoryId: product.subcategoryId ?? "",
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
        <label className="admin-product-select"><input type="checkbox" name="pending-product-select" value={product.id} />{" "}{t("Select")}</label>
        <Image className="admin-product-image" src={product.image} alt={product.name} width={240} height={180} unoptimized />
        <div className="admin-product-summary">
          <h2><span className={product.contactInfoMatches.length || product.adultContentMatches.length ? "admin-moderation-highlight" : undefined}>{product.name}</span></h2>
          <p>{product.vendor?.name ?? t("Vendor")} · {product.category.name}{" "}{t("· Submitted")}{" "}{t.date(product.createdAt, { year: "numeric", month: "numeric", day: "numeric" })}</p>
          <p>{t("Awaiting Admin Approval ·")}{" "}{t.num(product.stock)}{" "}{t("in stock · Listing")}{" "}{t.money(Number(product.price))}{product.dropshippingBdLink ? ` · ${t("Supplier cost")} ${t.money(product.dropshippingBdLink.costPrice)}` : product.resellapiLink ? ` · ${t("Supplier cost")} ${t.money(product.resellapiLink.costPrice)}` : product.vendorPrice !== null ? ` · Vendor price ${t.money(Number(product.vendorPrice))}` : ""}</p>
          {product.adminModifiedAt && <p>{t("Last modified by Admin")}{" "}{product.adminModifiedBy?.name ?? product.adminModifiedBy?.email ?? t("Admin")} · {t.date(product.adminModifiedAt, { dateStyle: "short", timeStyle: "medium" })}</p>}
          {(product.contactInfoMatches.length > 0 || product.adultContentMatches.length > 0) && <p className="admin-moderation-highlight" style={{ whiteSpace: "pre-line" }}>{productDescriptionText(product.description)}</p>}
        </div>
        {product.contactInfoMatches.length > 0 && <aside className="admin-moderation-warning" role="note"><h3>{t("🚨 Contact Information Detected")}</h3><ul>{product.contactInfoMatches.map((match) => <li key={match}>{match}</li>)}</ul></aside>}
        {product.adultContentMatches.length > 0 && <aside className="admin-moderation-warning" role="note"><h3>{t("🚨 Adult Content Warning")}</h3><p>{t("Detected words:")}{" "}{product.adultContentMatches.join(", ")}</p></aside>}
        <details className="admin-product-details">
          <summary className="button-outline">{t("View Details")}</summary>
          <div className="admin-product-detail-body">
            <div className="product-description" dangerouslySetInnerHTML={{ __html: productDescriptionHtml(product.description) }} />
            {product.sku && <p>{t("SKU:")}{" "}{product.sku}</p>}
            {product.variants.length > 0 && <p>{t("Options:")}{" "}{product.variants.join(", ")}</p>}
            {(product.itemLength || product.itemWidth || product.itemHeight) && <p>{t("Item dimensions:")}{" "}{[product.itemLength, product.itemWidth, product.itemHeight].map((value) => value?.toString() ?? "—").join(" × ")}{" "}{t("cm")}</p>}
            {(product.shippingLength || product.shippingWidth || product.shippingHeight) && <p>{t("Package dimensions:")}{" "}{[product.shippingLength, product.shippingWidth, product.shippingHeight].map((value) => value?.toString() ?? "—").join(" × ")}{" "}{t("cm")}</p>}
            {product.shippingWeight && <p>{t("Package weight:")}{" "}{product.shippingWeight.toString()} g</p>}
            <div className="admin-product-gallery">{product.images.map((image, index) => <Image key={`${product.id}-${index}`} src={image} alt={`${product.name} image ${index + 1}`} width={160} height={120} unoptimized />)}</div>
            {product.video && <video controls preload="metadata" src={product.video}>{t("Video preview")}</video>}
          </div>
        </details>
        <details className="admin-product-edit">
          <summary className="button-outline">{t("Edit Product")}</summary>
          <AdminProductEditForm product={editableProduct} categories={categories} subcategories={subcategories} />
        </details>
        <AdminProductReview productId={product.id} approvalStatus={product.approvalStatus} />
      </article>;
      })}</AdminProductBulkActions>}
    <h2 style={{ marginTop: 32 }}>{t("Recently reviewed")}</h2>
    {!reviewedProducts.length ? <div className="empty-state">{t("Reviewed vendor products will appear here.")}</div> :
      <div className="admin-product-queue">{reviewedProducts.map((product) => <article className="portal-card admin-product-card" key={product.id}>
        <div className="admin-product-summary">
          <h2>{product.name}</h2>
          <p>{product.vendor?.name ?? t("Vendor")}{" "}{t("· Source:")}{" "}{product.cjLink ? t("CJ Dropshipping") : product.dropbazarLink ? t("DropBazar BD") : t("Local Vendor")} · {product.category.name}{" "}{t("· Submitted")}{" "}{t.date(product.createdAt, { year: "numeric", month: "numeric", day: "numeric" })}</p>
          <p>{product.approvalStatus === "APPROVED" ? t("Approved") : t("Rejected")} · {product.isActive ? t("Published") : t("Hidden")} · {t.money(Number(product.price))}</p>
          {product.adminModifiedAt && <p>{t("Last modified by Admin")}{" "}{product.adminModifiedBy?.name ?? product.adminModifiedBy?.email ?? t("Admin")} · {t.date(product.adminModifiedAt, { dateStyle: "short", timeStyle: "medium" })}</p>}
          {product.rejectionReason && <p>{t("Reason:")}{" "}{product.rejectionReason}</p>}
        </div>
        <AdminProductReview productId={product.id} approvalStatus={product.approvalStatus} />
      </article>)}</div>}
  </main>;
}
