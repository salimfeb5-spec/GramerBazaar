import Link from "next/link";
import { notFound } from "next/navigation";
import { VendorProductForm } from "@/components/VendorProductForm";
import { getCommissionRate } from "@/lib/commission";
import { requireVendor } from "@/lib/portal-access";
import { productImageMediaId, productImageUrl, productVideoUrl } from "@/lib/media-urls";
import { prisma } from "@/lib/prisma";
import { variantAttributes } from "@/lib/product-variants";
import { vendorShippingAddressMissingFields } from "@/lib/vendor-shipping-address";
import { sanitizeProductDescription } from "@/lib/rich-text";
import { getT } from "@/lib/i18n/server";

// Always load fresh values from the database (never a cached render).
export const dynamic = "force-dynamic";

export default async function EditVendorProductPage({ params }: { params: Promise<{ productId: string }> }) {
  const t = await getT();
  const { vendor } = await requireVendor();
  const { productId } = await params;
  const [product, categories, commissionRate] = await Promise.all([
    prisma.product.findFirst({
      where: { id: productId, vendorId: vendor.id },
      include: {
        productVariants: { orderBy: [{ size: "asc" }, { color: "asc" }] },
        media: { select: { id: true, type: true, position: true, fileName: true }, orderBy: { position: "asc" } }
      }
    }),
    prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    getCommissionRate()
  ]);
  if (!product) notFound();
  const imageMedia = product.media.filter((item) => item.type === "IMAGE");
  const imageUrls = product.images.length ? product.images : [product.image];
  const images = imageUrls.map((image, index) => {
    const mediaId = productImageMediaId(product.id, image, index, imageMedia);
    return {
      ...(mediaId ? { id: mediaId } : {}),
      src: productImageUrl(product.id, image, index, mediaId)
    };
  });
  const videoMedia = product.media.find((item) => item.type === "VIDEO");
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller studio")}</span>
    <h1>{t("Edit product")}</h1>
    <p className="subpage-lead">{t("Saving changes sends this product back to admin review before the updated listing is published.")}</p>
    <p><Link href="/vendor/products">{t("← Back to products")}</Link></p>
    {vendor.isApproved
      ? <VendorProductForm
          categories={categories}
          commissionRate={commissionRate}
          shippingAddressProblems={vendorShippingAddressMissingFields(vendor)}
          product={{
            id: product.id,
            name: product.name,
            description: sanitizeProductDescription(product.description),
            categoryId: product.categoryId,
            gender: product.gender,
            ageGroup: product.ageGroup,
            stock: product.stock,
            vendorPrice: Number(product.vendorPrice ?? product.price),
            shippingIncluded: product.shippingIncluded,
            promoBadge: product.promoBadge,
            itemLength: product.itemLength === null ? null : Number(product.itemLength),
            itemWidth: product.itemWidth === null ? null : Number(product.itemWidth),
            itemHeight: product.itemHeight === null ? null : Number(product.itemHeight),
            shippingLength: product.shippingLength === null ? null : Number(product.shippingLength),
            shippingWidth: product.shippingWidth === null ? null : Number(product.shippingWidth),
            shippingHeight: product.shippingHeight === null ? null : Number(product.shippingHeight),
            shippingWeight: product.shippingWeight === null ? null : Number(product.shippingWeight),
            // Units are nullable in the database; the form treats a missing unit as cm / g.
            lengthUnit: product.lengthUnit ?? undefined,
            widthUnit: product.widthUnit ?? undefined,
            heightUnit: product.heightUnit ?? undefined,
            weightUnit: product.weightUnit ?? undefined,
            sku: product.sku,
            variants: product.productVariants.map((variant) => ({
              size: variant.size,
              color: variant.color,
              attributes: variantAttributes(variant),
              stock: variant.stock,
              sku: variant.sku,
              priceAdjustment: variant.priceAdjustment === null ? null : Number(variant.priceAdjustment)
            })),
            images,
            ...(product.video ? {
              video: {
                id: videoMedia?.id ?? "",
                src: productVideoUrl(product.id, product.video, videoMedia?.id),
                fileName: videoMedia?.fileName ?? "Product video.mp4"
              }
            } : {})
          }}
        />
      : <div className="notice">{t("Your seller profile must be approved before editing products.")}</div>}
  </main>;
}
