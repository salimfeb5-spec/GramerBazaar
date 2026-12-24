/**
 * Creates a product from the product form (multipart). Shared by Seller Studio (/api/vendor/products,
 * the vendor's own store, always pending approval) and Admin → Add Product (/api/admin/store-products,
 * any existing store; the Master Admin publishes directly, Sub-Admins follow the approval rules).
 */
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { isUploadedFile, uploadedImage } from "@/lib/uploaded-media";
import { getCommissionRate } from "@/lib/commission";
import { calculateProductPricing } from "@/lib/product-pricing";
import { detectProductContent } from "@/lib/product-content-moderation";
import { productDescriptionSchema, productDescriptionText } from "@/lib/rich-text";
import { ageGroups, genders } from "@/lib/google-merchant";
import { hasValidVariantPricing, productVariantsSchema, variantAttributes, variantLabel } from "@/lib/product-variants";
import { verifyProductVideoUpload } from "@/lib/product-media-storage";
import { vendorShippingAddressMissingFields } from "@/lib/vendor-shipping-address";
import { parsePromoBadgeInput } from "@/lib/promo-badge";
import { MARKET_CURRENCY } from "@/lib/market";
import { resolveSubcategoryId, SubcategoryError } from "@/lib/subcategories";
import type { Prisma, Vendor } from "@prisma/client";

const productSchema = z.object({
  name: z.string().trim().min(3).max(120),
  description: productDescriptionSchema,
  vendorPrice: z.number().positive().max(10000000),
  shippingIncluded: z.enum(["true", "false"]).optional().transform((value) => value !== "false"),
  stock: z.number().int().min(0).max(100000).default(0),
  variants: productVariantsSchema,
  itemLength: z.number().positive().max(100000).optional(),
  itemWidth: z.number().positive().max(100000).optional(),
  itemHeight: z.number().positive().max(100000).optional(),
  shippingWeight: z.number().positive().max(100000).optional(),
  shippingLength: z.number().positive().max(100000).optional(),
  shippingWidth: z.number().positive().max(100000).optional(),
  shippingHeight: z.number().positive().max(100000).optional(),
  lengthUnit: z.enum(["CM", "FT", "IN"]).optional().default("CM"),
  widthUnit: z.enum(["CM", "FT", "IN"]).optional().default("CM"),
  heightUnit: z.enum(["CM", "FT", "IN"]).optional().default("CM"),
  weightUnit: z.enum(["g", "kg", "lb"]).optional().default("g"),
  categoryId: z.string().min(1),
  gender: z.enum(genders).nullable().optional(),
  ageGroup: z.enum(ageGroups).nullable().optional(),
  images: z.array(z.enum(["image/jpeg", "image/png", "image/webp"])).min(1).max(7)
});

const imageOrderSchema = z.array(z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new"), index: z.number().int().min(0).max(6) }),
  z.object({ kind: z.literal("existing"), id: z.string().min(1).max(200) }),
  z.object({ kind: z.literal("existing-url"), url: z.string().min(1).max(2048) })
])).min(1).max(7);
const videoUploadSchema = z.object({
  publicId: z.string().min(1).max(255),
  url: z.string().url().max(2048),
  fileName: z.string().trim().min(1).max(255)
});


export type CreateProductOptions = {
  /** The store the product is created in. */
  findVendor: () => Promise<Vendor | null>;
  missingVendorError: string;
  missingVendorStatus?: number;
  /** Wording when the store has no complete ship-from address (default: the vendor's own wording). */
  missingAddressError?: (missing: string[], vendor: Vendor) => string;
  /** true: approved and live straight away (Master Admin). false: pending approval (vendors, Sub-Admins). */
  publish: boolean;
  allowVideo: boolean;
  allowSubcategory: boolean;
  afterCreate?: (tx: Prisma.TransactionClient, product: { id: string; name: string; slug: string }, vendor: Vendor) => Promise<void>;
};

export async function createProductFromForm(formData: FormData, options: CreateProductOptions) {
  if (formData.has("sku")) return NextResponse.json({ error: "SKU is generated automatically and cannot be set by sellers." }, { status: 400 });
  const imageFiles = formData.getAll("images");
  if (imageFiles.length > 7 || imageFiles.some((file) => !(file instanceof File))) {
    return NextResponse.json({ error: "Upload between 1 and 7 supported product images." }, { status: 400 });
  }
  let images: Awaited<ReturnType<typeof uploadedImage>>[];
  try {
    images = await Promise.all(imageFiles.filter(isUploadedFile).map(uploadedImage));
  } catch (error) {
    console.error("Vendor product media upload failed.", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "The uploaded product media is invalid." }, { status: 400 });
  }
  if (!images.length) return NextResponse.json({ error: "Upload at least one supported product image." }, { status: 400 });
  let videoUpload: z.infer<typeof videoUploadSchema> | undefined;
  const rawVideoUpload = formData.get("videoUpload");
  if (typeof rawVideoUpload === "string" && rawVideoUpload && !options.allowVideo) {
    return NextResponse.json({ error: "Add the product video later from the store's product page." }, { status: 400 });
  }
  if (typeof rawVideoUpload === "string" && rawVideoUpload) {
    let value: unknown;
    try {
      value = JSON.parse(rawVideoUpload);
    } catch {
      return NextResponse.json({ error: "Product video details must be valid JSON." }, { status: 400 });
    }
    const result = videoUploadSchema.safeParse(value);
    if (!result.success) return NextResponse.json({ error: "The uploaded product video details are invalid." }, { status: 400 });
    videoUpload = result.data;
  }
  let imageOrder: z.infer<typeof imageOrderSchema> | undefined;
  const rawImageOrder = formData.get("imageOrder");
  if (typeof rawImageOrder === "string" && rawImageOrder) {
    try {
      const result = imageOrderSchema.safeParse(JSON.parse(rawImageOrder));
      if (!result.success) return NextResponse.json({ error: "Product image order is invalid." }, { status: 400 });
      imageOrder = result.data;
    } catch {
      return NextResponse.json({ error: "Product image order must be valid JSON." }, { status: 400 });
    }
  }
  const optionalNumber = (key: string) => {
    const value = String(formData.get(key) ?? "").trim();
    return value ? Number(value) : undefined;
  };
  let variantsInput: unknown = [];
  try {
    const rawVariants = formData.get("variants");
    if (typeof rawVariants === "string" && rawVariants) variantsInput = JSON.parse(rawVariants);
  } catch {
    return NextResponse.json({ error: "Product variants must be valid JSON." }, { status: 400 });
  }
  const rawStock = String(formData.get("stock") ?? "").trim();
  const promoBadge = parsePromoBadgeInput(formData.get("promoBadge") ?? undefined);
  if (promoBadge === "invalid") return NextResponse.json({ error: "Choose one of the listed product badges." }, { status: 400 });
  const parsed = productSchema.safeParse({
    name: formData.get("name"),
    description: formData.get("description"),
    vendorPrice: Number(formData.get("vendorPrice")),
    shippingIncluded: formData.get("shippingIncluded") ?? undefined,
    stock: rawStock ? Number(rawStock) : 0,
    variants: variantsInput,
    itemLength: optionalNumber("itemLength"),
    itemWidth: optionalNumber("itemWidth"),
    itemHeight: optionalNumber("itemHeight"),
    shippingWeight: optionalNumber("shippingWeight"),
    shippingLength: optionalNumber("shippingLength") ?? optionalNumber("packageLength"),
    shippingWidth: optionalNumber("shippingWidth") ?? optionalNumber("packageWidth"),
    shippingHeight: optionalNumber("shippingHeight") ?? optionalNumber("packageHeight"),
    lengthUnit: String(formData.get("lengthUnit") ?? formData.get("packageUnit") ?? "CM").toUpperCase(),
    widthUnit: String(formData.get("widthUnit") ?? formData.get("packageUnit") ?? "CM").toUpperCase(),
    heightUnit: String(formData.get("heightUnit") ?? formData.get("packageUnit") ?? "CM").toUpperCase(),
    weightUnit: String(formData.get("weightUnit") ?? "g").toLowerCase(),
    categoryId: formData.get("categoryId"),
    gender: String(formData.get("gender") ?? "").trim() || null,
    ageGroup: String(formData.get("ageGroup") ?? "").trim() || null,
    images: images.map((image) => image.contentType)
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.map(String).join(".");
    return NextResponse.json({
      error: issue ? `${field ? `${field}: ` : ""}${issue.message}` : "Check the product details and try again."
    }, { status: 400 });
  }
  if (!parsed.data.shippingIncluded && !(parsed.data.shippingLength && parsed.data.shippingWidth && parsed.data.shippingHeight && parsed.data.shippingWeight)) {
    return NextResponse.json({ error: "Shipping is not included for this product, so the package length, width, height and weight are required. Customers are charged shipping from these." }, { status: 400 });
  }
  if (!hasValidVariantPricing(parsed.data.variants, parsed.data.vendorPrice)) {
    return NextResponse.json({ error: "Each variant must retain positive vendor earnings after its price adjustment." }, { status: 400 });
  }

  const vendor = await options.findVendor();
  // Unapproved sellers may list products: every new product is saved PENDING (isApproved false) and
  // stays hidden until an admin approves it — the same rule /vendor/join already uses for the first product.
  // (Admin → Add Product: the chosen store; the Master Admin publishes directly, Sub-Admins follow approval.)
  if (!vendor) return NextResponse.json({ error: options.missingVendorError }, { status: options.missingVendorStatus ?? 403 });
  // Paid-shipping products need a complete ship-from address (EasyPost requirement).
  const missingAddress = vendorShippingAddressMissingFields(vendor);
  if (!parsed.data.shippingIncluded && missingAddress.length) {
    const error = options.missingAddressError ? options.missingAddressError(missingAddress, vendor) : `Shipping rates cannot be calculated until your shipping address is completed. Missing: ${missingAddress.join(", ")}. Update it in Profile settings, or tick "Shipping Cost Included".`;
    return NextResponse.json({ error, missingAddressFields: missingAddress }, { status: 400 });
  }
  if (imageOrder?.some((image) => image.kind !== "new")) return NextResponse.json({ error: "New products can only contain newly uploaded images." }, { status: 400 });
  const orderedIndexes = imageOrder?.map((image) => image.kind === "new" ? image.index : -1) ?? images.map((_, index) => index);
  if (orderedIndexes.length !== images.length || new Set(orderedIndexes).size !== images.length || orderedIndexes.some((index) => index < 0 || index >= images.length)) {
    return NextResponse.json({ error: "Product image order does not match the uploaded images." }, { status: 400 });
  }
  let verifiedVideo: Awaited<ReturnType<typeof verifyProductVideoUpload>> | undefined;
  if (videoUpload) {
    try {
      verifiedVideo = await verifyProductVideoUpload(vendor.id, videoUpload);
    } catch (error) {
      console.error("Uploaded product video could not be verified.", error);
      return NextResponse.json({ error: error instanceof Error ? error.message : "The uploaded product video could not be verified." }, { status: 400 });
    }
  }
  const category = await prisma.category.findUnique({ where: { id: parsed.data.categoryId }, select: { id: true } });
  if (!category) return NextResponse.json({ error: "Choose an available category." }, { status: 400 });
  let subcategoryId: string | null = null;
  if (options.allowSubcategory) {
    try {
      subcategoryId = await resolveSubcategoryId(prisma, category.id, String(formData.get("subcategoryId") ?? "").trim() || null);
    } catch (error) {
      if (error instanceof SubcategoryError) return NextResponse.json({ error: error.message }, { status: 400 });
      throw error;
    }
  }
  const slugBase = parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
  const contentFlags = detectProductContent(parsed.data.name, productDescriptionText(parsed.data.description));

  let creationStage = "commission lookup and pricing";
  try {
    const commissionRate = await getCommissionRate();
    const pricing = calculateProductPricing(parsed.data.vendorPrice, commissionRate);
    const variants = parsed.data.variants.map((variant) => variantLabel(variantAttributes(variant)));
    const stock = parsed.data.variants.length
      ? parsed.data.variants.reduce((total, variant) => total + variant.stock, 0)
      : parsed.data.stock;
    const productId = randomUUID();
    const imageMedia = images.map((media, position) => ({ id: randomUUID(), ...media, position }));
    const orderedImageMedia = orderedIndexes.map((index) => imageMedia[index]);
    orderedImageMedia.forEach((media, position) => { media.position = position; });
    const videoMedia = verifiedVideo ? { id: randomUUID(), ...verifiedVideo, contentType: "video/mp4" } : undefined;
    const imageUrls = orderedImageMedia.map((media) => `/api/products/${productId}/media/${media.id}`);
    creationStage = "product and media database transaction";
    const product = await prisma.$transaction(async (transaction) => {
      const allocated = await transaction.$queryRaw<{ sku: string }[]>`SELECT allocate_product_sku(${vendor.name}) AS sku`;
      if (!allocated[0]?.sku) throw new Error("Product SKU allocation returned no SKU.");
      const created = await transaction.product.create({
        data: {
          id: productId,
          name: parsed.data.name,
          description: parsed.data.description,
          price: pricing.listingPrice,
          vendorPrice: pricing.vendorPrice,
          shippingIncluded: parsed.data.shippingIncluded,
          promoBadge: promoBadge ?? null,
          stock,
          sku: allocated[0].sku,
          itemLength: parsed.data.itemLength,
          itemWidth: parsed.data.itemWidth,
          itemHeight: parsed.data.itemHeight,
          shippingWeight: parsed.data.shippingWeight,
          shippingLength: parsed.data.shippingLength,
          shippingWidth: parsed.data.shippingWidth,
          shippingHeight: parsed.data.shippingHeight,
          lengthUnit: parsed.data.lengthUnit,
          widthUnit: parsed.data.widthUnit,
          heightUnit: parsed.data.heightUnit,
          weightUnit: parsed.data.weightUnit,
          categoryId: parsed.data.categoryId,
          gender: parsed.data.gender ?? null,
          ageGroup: parsed.data.ageGroup ?? null,
          image: imageUrls[0],
          images: imageUrls,
          video: videoMedia ? `/api/products/${productId}/media/${videoMedia.id}` : undefined,
          variants,
          slug: `${slugBase || "product"}-${randomUUID().slice(0, 8)}`,
          vendorId: vendor.id,
          currency: MARKET_CURRENCY,
          isActive: true,
          ...(subcategoryId ? { subcategoryId } : {}),
          ...(options.publish
            ? { isApproved: true, approvalStatus: "APPROVED" as const, status: "ACTIVE" as const, reviewedAt: new Date() }
            : { isApproved: false, approvalStatus: "PENDING" as const, status: "DRAFT" as const }),
          contactInfoMatches: contentFlags.contactInfoMatches,
          adultContentMatches: contentFlags.adultContentMatches,
          imageModerationStatus: "NOT_REVIEWED"
        },
        select: { id: true, name: true, slug: true }
      });
      if (parsed.data.variants.length) {
        await transaction.productVariant.createMany({
          data: parsed.data.variants.map((variant) => {
            const attributes = variantAttributes(variant);
            return {
              id: randomUUID(),
              productId,
              size: attributes.Size ?? "",
              color: attributes.Color ?? "",
              attributes,
              sku: "sku" in variant ? variant.sku || null : null,
              priceAdjustment: "priceAdjustment" in variant ? variant.priceAdjustment ?? null : null,
              stock: variant.stock
            };
          })
        });
      }
      await transaction.productMedia.createMany({
        data: [
          ...orderedImageMedia.map((media) => ({
            id: media.id,
            productId,
            type: "IMAGE" as const,
            contentType: media.contentType,
            data: media.data,
            position: media.position
          })),
          ...(videoMedia ? [{
            id: videoMedia.id,
            productId,
            type: "VIDEO" as const,
            contentType: videoMedia.contentType,
            data: null,
            url: videoMedia.url,
            publicId: videoMedia.publicId,
            fileName: videoMedia.fileName,
            position: 0
          }] : [])
        ]
      });
      await options.afterCreate?.(transaction, created, vendor);
      return created;
    });
    return NextResponse.json({ product }, { status: 201 });
  } catch (error) {
    console.error(`Vendor product creation failed during ${creationStage}.`, error);
    if (verifiedVideo) {
      console.error("The uploaded product video may require storage cleanup after the failed creation.", verifiedVideo.publicId);
    }
    return NextResponse.json({ error: "We could not save that product. Please try again." }, { status: 500 });
  }
}
