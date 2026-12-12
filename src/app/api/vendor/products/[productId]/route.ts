import { clearMismatchedSubcategory } from "@/lib/subcategories";
import { NextResponse } from "next/server";
import { VENDOR_SETTABLE_PRODUCT_STATUSES, isModeratedProductStatus, productStatusLabels } from "@/lib/product-status";
import { vendorShippingAddressMissingFields } from "@/lib/vendor-shipping-address";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { protectMutation } from "@/lib/api-security";
import { isUploadedFile, uploadedImage } from "@/lib/uploaded-media";
import { getCommissionRate } from "@/lib/commission";
import { calculateProductPricing } from "@/lib/product-pricing";
import { detectProductContent } from "@/lib/product-content-moderation";
import { productDescriptionSchema, productDescriptionText } from "@/lib/rich-text";
import { ageGroups, genders } from "@/lib/google-merchant";
import { hasValidVariantPricing, productVariantsSchema, variantAttributes, variantLabel } from "@/lib/product-variants";
import { deleteProductVideo, verifyProductVideoUpload } from "@/lib/product-media-storage";
import { productImageMediaId } from "@/lib/media-urls";
import { PROMO_BADGES, parsePromoBadgeInput } from "@/lib/promo-badge";

const updateSchema = z.object({
  stock: z.number().int().min(0).max(100000).optional(),
  price: z.number().positive().max(10000000).optional(),
  isActive: z.boolean().optional(),
  status: z.enum(VENDOR_SETTABLE_PRODUCT_STATUSES).optional(),
  /** Display-only promotion label: saved straight away, no re-approval. null = no badge. */
  promoBadge: z.enum(PROMO_BADGES).nullable().optional()
}).refine((value) => Object.keys(value).length > 0);

const editSchema = z.object({
  name: z.string().trim().min(3).max(120),
  description: productDescriptionSchema,
  vendorPrice: z.number().positive().max(10000000),
  shippingIncluded: z.enum(["true", "false"]).optional(),
  stock: z.number().int().min(0).max(100000).default(0),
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
  variants: productVariantsSchema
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

async function updateProductDetails(request: Request, productId: string, vendorId: string) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch (error) {
    console.error("Vendor product edit form data could not be parsed.", error);
    return NextResponse.json({ error: "Upload product details using the product form." }, { status: 400 });
  }
  if (formData.has("sku")) return NextResponse.json({ error: "SKU is generated automatically and cannot be changed by sellers." }, { status: 400 });
  const imageFiles = formData.getAll("images");
  if (imageFiles.length > 7 || imageFiles.some((file) => !(file instanceof File))) {
    return NextResponse.json({ error: "Upload no more than 7 supported product images." }, { status: 400 });
  }
  const product = await prisma.product.findFirst({
    where: { id: productId, vendorId },
    select: {
      id: true,
      status: true,
      image: true,
      images: true,
      video: true,
      stock: true,
      shippingIncluded: true,
      shippingLength: true,
      shippingWidth: true,
      shippingHeight: true,
      shippingWeight: true,
      media: { select: { id: true, type: true, position: true, publicId: true }, orderBy: { position: "asc" } }
    }
  });
  if (!product) return NextResponse.json({ error: "That product was not found in your shop." }, { status: 404 });

  let images: Awaited<ReturnType<typeof uploadedImage>>[];
  try {
    images = await Promise.all(imageFiles.filter(isUploadedFile).map(uploadedImage));
  } catch (error) {
    console.error("Vendor product edit media upload failed.", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "The uploaded product media is invalid." }, { status: 400 });
  }
  let videoUpload: z.infer<typeof videoUploadSchema> | undefined;
  const rawVideoUpload = formData.get("videoUpload");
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
  const removeVideo = formData.get("removeVideo") === "true";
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
  const apparelField = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" ? value.trim() || null : undefined;
  };
  const parsed = editSchema.safeParse({
    name: formData.get("name"),
    description: formData.get("description"),
    vendorPrice: Number(formData.get("vendorPrice")),
    shippingIncluded: formData.get("shippingIncluded") ?? undefined,
    stock: rawStock ? Number(rawStock) : 0,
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
    gender: apparelField("gender"),
    ageGroup: apparelField("ageGroup"),
    variants: variantsInput
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json({ error: issue ? `${issue.path.map(String).join(".")}: ${issue.message}` : "Check the product details and try again." }, { status: 400 });
  }
  if (!hasValidVariantPricing(parsed.data.variants, parsed.data.vendorPrice)) {
    return NextResponse.json({ error: "Each variant must retain positive vendor earnings after its price adjustment." }, { status: 400 });
  }
  // Blank fields keep the saved value (Prisma ignores undefined), so check the values the product will have after saving.
  const willIncludeShipping = parsed.data.shippingIncluded === undefined ? product.shippingIncluded : parsed.data.shippingIncluded === "true";
  const effectivePackage = [
    parsed.data.shippingLength ?? Number(product.shippingLength ?? 0),
    parsed.data.shippingWidth ?? Number(product.shippingWidth ?? 0),
    parsed.data.shippingHeight ?? Number(product.shippingHeight ?? 0),
    parsed.data.shippingWeight ?? Number(product.shippingWeight ?? 0)
  ];
  if (!willIncludeShipping) {
    // Paid-shipping products need a complete ship-from address (EasyPost requirement).
    const shipFrom = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { addressLine: true, city: true, state: true, postalCode: true, countryCode: true } });
    const missingAddress = vendorShippingAddressMissingFields(shipFrom);
    if (missingAddress.length) {
      return NextResponse.json({ error: `Shipping rates cannot be calculated until your shipping address is completed. Missing: ${missingAddress.join(", ")}. Update it in Profile settings, or tick "Shipping Cost Included".`, missingAddressFields: missingAddress }, { status: 400 });
    }
  }
  if (!willIncludeShipping && effectivePackage.some((value) => !(value > 0))) {
    return NextResponse.json({ error: "Shipping is not included for this product, so the package length, width, height and weight are required. Customers are charged shipping from these." }, { status: 400 });
  }
  const existingImageUrls = product.images.length ? product.images : [product.image];
  const imageMediaRows = product.media.filter((media) => media.type === "IMAGE");
  const fallbackOrder = [
    ...existingImageUrls.map((url, position) => {
      const mediaId = productImageMediaId(productId, url, position, imageMediaRows);
      return mediaId ? { kind: "existing" as const, id: mediaId } : { kind: "existing-url" as const, url };
    }),
    ...images.map((_, index) => ({ kind: "new" as const, index }))
  ];
  const orderedImages = imageOrder ?? fallbackOrder;
  if (orderedImages.length > 7 || !orderedImages.length) {
    return NextResponse.json({ error: "A product must have between 1 and 7 images." }, { status: 400 });
  }
  const selectedIds = new Set<string>();
  const selectedUrls = new Set<string>();
  const selectedNewIndexes = new Set<number>();
  const resolvedImageOrder: Array<{ url: string; mediaId?: string; newIndex?: number }> = [];
  for (const entry of orderedImages) {
    if (entry.kind === "existing") {
      const existing = imageMediaRows.find((media) => media.id === entry.id);
      if (!existing || selectedIds.has(existing.id)) return NextResponse.json({ error: "One or more selected product images are invalid." }, { status: 400 });
      selectedIds.add(existing.id);
      resolvedImageOrder.push({ url: `/api/products/${productId}/media/${existing.id}`, mediaId: existing.id });
    } else if (entry.kind === "existing-url") {
      if (!existingImageUrls.includes(entry.url) || selectedUrls.has(entry.url)) return NextResponse.json({ error: "One or more selected product images are invalid." }, { status: 400 });
      selectedUrls.add(entry.url);
      resolvedImageOrder.push({ url: entry.url });
    } else {
      if (entry.index >= images.length || selectedNewIndexes.has(entry.index)) return NextResponse.json({ error: "Product image order does not match the uploaded images." }, { status: 400 });
      selectedNewIndexes.add(entry.index);
      resolvedImageOrder.push({ url: "", newIndex: entry.index });
    }
  }
  if (selectedNewIndexes.size !== images.length) return NextResponse.json({ error: "Product image order does not match the uploaded images." }, { status: 400 });
  let verifiedVideo: Awaited<ReturnType<typeof verifyProductVideoUpload>> | undefined;
  if (videoUpload) {
    try {
      verifiedVideo = await verifyProductVideoUpload(vendorId, videoUpload);
    } catch (error) {
      console.error("Uploaded product video could not be verified.", error);
      return NextResponse.json({ error: error instanceof Error ? error.message : "The uploaded product video could not be verified." }, { status: 400 });
    }
  }
  const category = await prisma.category.findUnique({ where: { id: parsed.data.categoryId }, select: { id: true } });
  if (!category) return NextResponse.json({ error: "Choose an available category." }, { status: 400 });

  try {
    const contentFlags = detectProductContent(parsed.data.name, productDescriptionText(parsed.data.description));
    const pricing = calculateProductPricing(parsed.data.vendorPrice, await getCommissionRate());
    const newImageMedia = images.map((media) => ({ id: randomUUID(), ...media, position: 0 }));
    const imageUrls = resolvedImageOrder.map((entry, position) => {
      if (entry.newIndex === undefined) return entry.url;
      const media = newImageMedia[entry.newIndex];
      media.position = position;
      entry.url = `/api/products/${productId}/media/${media.id}`;
      return entry.url;
    });
    const videoMedia = verifiedVideo ? { id: randomUUID(), ...verifiedVideo, contentType: "video/mp4" } : undefined;
    const oldVideoPublicIds = videoUpload || removeVideo
      ? product.media.filter((media) => media.type === "VIDEO" && media.publicId && media.publicId !== verifiedVideo?.publicId).map((media) => media.publicId!)
      : [];
    const variants = parsed.data.variants.map((variant) => variantLabel(variantAttributes(variant)));
    const stock = parsed.data.variants.length
      ? parsed.data.variants.reduce((total, variant) => total + variant.stock, 0)
      : parsed.data.stock;
    await prisma.$transaction(async (transaction) => {
      await transaction.cartItem.deleteMany({ where: { productId } });
      await transaction.product.update({
        where: { id: productId },
        data: {
          name: parsed.data.name,
          description: parsed.data.description,
          price: pricing.listingPrice,
          vendorPrice: pricing.vendorPrice,
          shippingIncluded: parsed.data.shippingIncluded === undefined ? product.shippingIncluded : parsed.data.shippingIncluded === "true",
          ...(promoBadge !== undefined ? { promoBadge } : {}),
          stock,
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
          ...(parsed.data.gender !== undefined ? { gender: parsed.data.gender } : {}),
          ...(parsed.data.ageGroup !== undefined ? { ageGroup: parsed.data.ageGroup } : {}),
          image: imageUrls[0] ?? product.image,
          images: imageUrls,
          ...(videoMedia
            ? { video: `/api/products/${productId}/media/${videoMedia.id}` }
            : removeVideo
              ? { video: null }
              : {}),
          variants,
          isApproved: false,
          approvalStatus: "PENDING",
          rejectionReason: null,
          reviewedAt: null,
          // An admin hide/suspension survives seller edits; only an admin can lift it.
          status: isModeratedProductStatus(product.status) ? product.status : "DRAFT",
          isActive: true,
          contactInfoMatches: contentFlags.contactInfoMatches,
          adultContentMatches: contentFlags.adultContentMatches,
          imageModerationStatus: "NOT_REVIEWED"
        }
      });
      // A subcategory set by an admin stays only while the product is in that subcategory's main category.
      await clearMismatchedSubcategory(transaction, productId, parsed.data.categoryId);
      await transaction.productVariant.deleteMany({ where: { productId } });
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
      const removedImageIds = imageMediaRows.filter((media) => !selectedIds.has(media.id)).map((media) => media.id);
      if (removedImageIds.length) {
        await transaction.productMedia.deleteMany({ where: { productId, type: "IMAGE", id: { in: removedImageIds } } });
      }
      for (let position = 0; position < resolvedImageOrder.length; position += 1) {
        const mediaId = resolvedImageOrder[position].mediaId;
        if (mediaId) await transaction.productMedia.update({ where: { id: mediaId }, data: { position } });
      }
      if (videoMedia || removeVideo) await transaction.productMedia.deleteMany({ where: { productId, type: "VIDEO" } });
      const newMedia = [
        ...newImageMedia.filter((media) => media.position >= 0).map((media) => ({
          id: media.id, productId, type: "IMAGE" as const, contentType: media.contentType, data: media.data, position: media.position
        })),
        ...(videoMedia ? [{
          id: videoMedia.id, productId, type: "VIDEO" as const, contentType: videoMedia.contentType,
          data: null, url: videoMedia.url, publicId: videoMedia.publicId, fileName: videoMedia.fileName, position: 0
        }] : [])
      ];
      if (newMedia.length) await transaction.productMedia.createMany({ data: newMedia });
    });
    const cleanupFailures: string[] = [];
    for (const publicId of oldVideoPublicIds) {
      try {
        await deleteProductVideo(publicId);
      } catch (error) {
        console.error("Replaced or removed product video could not be deleted from Cloudinary.", error);
        cleanupFailures.push(publicId);
      }
    }
    // Read back what the database actually stored, so the response proves the units persisted.
    const saved = await prisma.product.findUnique({
      where: { id: productId },
      select: { shippingIncluded: true, shippingLength: true, shippingWidth: true, shippingHeight: true, shippingWeight: true, lengthUnit: true, widthUnit: true, heightUnit: true, weightUnit: true }
    });
    return NextResponse.json({
      updated: true,
      approvalStatus: "PENDING",
      saved: saved && {
        shippingIncluded: saved.shippingIncluded,
        shippingLength: saved.shippingLength === null ? null : Number(saved.shippingLength),
        shippingWidth: saved.shippingWidth === null ? null : Number(saved.shippingWidth),
        shippingHeight: saved.shippingHeight === null ? null : Number(saved.shippingHeight),
        shippingWeight: saved.shippingWeight === null ? null : Number(saved.shippingWeight),
        lengthUnit: saved.lengthUnit,
        widthUnit: saved.widthUnit,
        heightUnit: saved.heightUnit,
        weightUnit: saved.weightUnit
      },
      ...(cleanupFailures.length ? { warning: "Product changes were saved, but an old video could not be removed from storage. Contact support." } : {})
    });
  } catch (error) {
    console.error("Vendor product edit failed.", error);
    if (verifiedVideo) {
      console.error("The uploaded product video may require storage cleanup after the failed edit.", verifiedVideo.publicId);
    }
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "That SKU is already in use. Enter a unique SKU or leave it blank." }, { status: 409 });
    }
    return NextResponse.json({ error: "We could not save those product changes. Please try again." }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ productId: string }> }) {
  const blocked = await protectMutation(request, { key: "vendor-product-update", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const { productId } = await params;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "VENDOR") return NextResponse.json({ error: "Only signed-in sellers can manage products." }, { status: 403 });
  const vendor = await prisma.vendor.findUnique({ where: { userId: session.user.id }, select: { id: true, isApproved: true } });
  if (!vendor?.isApproved) return NextResponse.json({ error: "Your seller profile must be approved before managing products." }, { status: 403 });
  if (request.headers.get("content-type")?.includes("multipart/form-data")) {
    return updateProductDetails(request, productId, vendor.id);
  }
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid price, stock quantity, visibility setting or product badge." }, { status: 400 });
  const product = await prisma.product.findFirst({ where: { id: productId, vendorId: vendor.id }, select: { id: true, status: true, productVariants: { select: { id: true } } } });
  if (!product) return NextResponse.json({ error: "That product was not found in your shop." }, { status: 404 });
  if (isModeratedProductStatus(product.status) && (parsed.data.status !== undefined || parsed.data.isActive !== undefined)) {
    return NextResponse.json({ error: `This product is ${productStatusLabels[product.status].toLowerCase()}. Contact support to have it reviewed.` }, { status: 403 });
  }
  if (parsed.data.stock !== undefined && product.productVariants.length) {
    return NextResponse.json({ error: "Update variant quantities in the product editor instead of changing total stock." }, { status: 400 });
  }
  const contentChanged = parsed.data.stock !== undefined || parsed.data.price !== undefined;
  const requestedStatus = parsed.data.status ?? (parsed.data.isActive === true ? "ACTIVE" : parsed.data.isActive === false ? "DRAFT" : undefined);
  if (!contentChanged && (requestedStatus === "ACTIVE" || requestedStatus === "SOLD")) {
    const approved = await prisma.product.findFirst({ where: { id: product.id, isApproved: true }, select: { id: true } });
    if (!approved) return NextResponse.json({ error: "A product must be approved by an administrator before it can be published or marked sold." }, { status: 403 });
  }

  try {
    await prisma.product.update({
      where: { id: product.id },
      data: {
        ...(parsed.data.stock !== undefined ? { stock: parsed.data.stock } : {}),
        ...(parsed.data.price !== undefined ? { price: parsed.data.price } : {}),
        ...(parsed.data.promoBadge !== undefined ? { promoBadge: parsed.data.promoBadge } : {}),
        ...(contentChanged ? {
          isApproved: false,
          approvalStatus: "PENDING",
          rejectionReason: null,
          reviewedAt: null,
          status: isModeratedProductStatus(product.status) ? product.status : "DRAFT",
          isActive: true
        } : requestedStatus ? {
          status: requestedStatus,
          isActive: requestedStatus !== "DRAFT"
        } : {})
      }
    });
    return NextResponse.json({ updated: true, ...(parsed.data.promoBadge !== undefined ? { promoBadge: parsed.data.promoBadge } : {}) });
  } catch (error) {
    console.error("Vendor product update failed.", error);
    return NextResponse.json({ error: "We could not update that product." }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ productId: string }> }) {
  const blocked = await protectMutation(request, { key: "vendor-product-delete", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "VENDOR") return NextResponse.json({ error: "Only signed-in sellers can manage products." }, { status: 403 });
  const { productId } = await params;
  const vendor = await prisma.vendor.findUnique({ where: { userId: session.user.id }, select: { id: true, isApproved: true } });
  if (!vendor?.isApproved) return NextResponse.json({ error: "Your seller profile must be approved before managing products." }, { status: 403 });
  const product = await prisma.product.findFirst({ where: { id: productId, vendorId: vendor.id }, select: { id: true } });
  if (!product) return NextResponse.json({ error: "That product was not found in your shop." }, { status: 404 });
  const orderCount = await prisma.orderItem.count({ where: { productId } });
  if (orderCount) return NextResponse.json({ error: "Products with order history cannot be deleted. Move it to draft instead." }, { status: 409 });
  try {
    await prisma.product.delete({ where: { id: productId } });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error("Vendor product deletion failed.", error);
    if (typeof error === "object" && error !== null && "code" in error && (error.code === "P2003" || error.code === "P2014")) {
      return NextResponse.json({ error: "Products with order history cannot be deleted. Move it to draft instead." }, { status: 409 });
    }
    return NextResponse.json({ error: "We could not delete that product." }, { status: 500 });
  }
}
