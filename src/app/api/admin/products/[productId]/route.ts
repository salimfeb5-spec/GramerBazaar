import { resolveSubcategoryId, SubcategoryError } from "@/lib/subcategories";
import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { randomUUID } from "node:crypto";
import { isUploadedFile, uploadedImage } from "@/lib/uploaded-media";
import { detectProductContent } from "@/lib/product-content-moderation";
import { productDescriptionSchema, productDescriptionText } from "@/lib/rich-text";
import { hasValidVariantPricing, productVariantsSchema, variantAttributes, variantLabel } from "@/lib/product-variants";
import { PRODUCT_STATUSES, isModeratedProductStatus } from "@/lib/product-status";
import { autoPostAfterApproval } from "@/lib/social-auto-post";
import { runAfterResponse } from "@/lib/run-after-response";
import { isAdminRole } from "@/lib/admin-roles";

const updateSchema = z.object({
  approved: z.boolean().optional(),
  rejectionReason: z.string().trim().min(1).max(1000).optional()
}).strict()
  .refine((value) => Object.keys(value).length > 0)
  .refine((value) => value.approved !== false || Boolean(value.rejectionReason), {
    message: "Add a reason before rejecting a product."
  })
  .refine((value) => value.approved === false || value.rejectionReason === undefined, {
    message: "A rejection reason is only valid when rejecting a product."
  });

const adminEditSchema = z.object({
  name: z.string().trim().min(3).max(120),
  categoryId: z.string().min(1),
  subcategoryId: z.string().max(80).optional(),
  description: productDescriptionSchema,
  price: z.number().positive().max(10000000),
  compareAt: z.number().positive().max(10000000).nullable(),
  sku: z.string().trim().max(80).nullable(),
  brand: z.string().trim().max(100).nullable(),
  shippingWeight: z.number().positive().max(100000).nullable(),
  itemLength: z.number().positive().max(100000).nullable(),
  itemWidth: z.number().positive().max(100000).nullable(),
  itemHeight: z.number().positive().max(100000).nullable(),
  shippingLength: z.number().positive().max(100000).nullable(),
  shippingWidth: z.number().positive().max(100000).nullable(),
  shippingHeight: z.number().positive().max(100000).nullable(),
  stock: z.number().int().min(0).max(100000),
  status: z.enum(PRODUCT_STATUSES),
  tags: z.array(z.string().trim().min(1).max(50)).max(50),
  variants: productVariantsSchema
}).superRefine((value, context) => {
  if (value.variants.reduce((total, variant) => total + variant.stock, 0) > 100000) {
    context.addIssue({ code: "custom", path: ["variants"], message: "Total inventory cannot exceed 100,000 units." });
  }
});

function isDuplicateSku(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

async function saveProductEdits(request: Request, productId: string, adminId: string) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Submit product edits using the admin form." }, { status: 400 });
  }
  const imageEntries = formData.getAll("images");
  if (imageEntries.some((entry) => !(entry instanceof File))) {
    return NextResponse.json({ error: "Upload valid product images." }, { status: 400 });
  }
  const imageFiles = imageEntries.filter(isUploadedFile);
  if (imageFiles.length > 7) return NextResponse.json({ error: "Upload no more than 7 product images." }, { status: 400 });

  let uploadedImages: Awaited<ReturnType<typeof uploadedImage>>[];
  try {
    uploadedImages = await Promise.all(imageFiles.map(uploadedImage));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The uploaded product images are invalid." }, { status: 400 });
  }

  const optionalText = (key: string) => String(formData.get(key) ?? "").trim() || null;
  const optionalNumber = (key: string) => {
    const value = String(formData.get(key) ?? "").trim();
    return value ? Number(value) : null;
  };
  const stockText = String(formData.get("stock") ?? "").trim();
  let variantsInput: unknown;
  try {
    variantsInput = JSON.parse(String(formData.get("variants") ?? "[]"));
  } catch {
    return NextResponse.json({ error: "Product variants must be valid JSON." }, { status: 400 });
  }
  const tags = String(formData.get("tags") ?? "").split(",").map((tag) => tag.trim()).filter(Boolean);
  const parsed = adminEditSchema.safeParse({
    name: formData.get("name"),
    categoryId: formData.get("categoryId"),
    subcategoryId: typeof formData.get("subcategoryId") === "string" ? formData.get("subcategoryId") : undefined,
    description: formData.get("description"),
    price: Number(formData.get("price")),
    compareAt: optionalNumber("compareAt"),
    sku: optionalText("sku"),
    brand: optionalText("brand"),
    shippingWeight: optionalNumber("shippingWeight"),
    itemLength: optionalNumber("itemLength"),
    itemWidth: optionalNumber("itemWidth"),
    itemHeight: optionalNumber("itemHeight"),
    shippingLength: optionalNumber("shippingLength"),
    shippingWidth: optionalNumber("shippingWidth"),
    shippingHeight: optionalNumber("shippingHeight"),
    stock: stockText ? Number(stockText) : 0,
    status: formData.get("status"),
    tags,
    variants: variantsInput
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json({ error: issue?.message ?? "Check the product details and try again." }, { status: 400 });
  }
  const category = await prisma.category.findUnique({ where: { id: parsed.data.categoryId }, select: { id: true } });
  if (!category) return NextResponse.json({ error: "Choose an available category." }, { status: 400 });
  // Step 2: subcategory of the chosen main category (optional).
  let subcategoryId: string | null;
  try {
    const current = await prisma.product.findUnique({ where: { id: productId }, select: { subcategoryId: true } });
    subcategoryId = await resolveSubcategoryId(prisma, category.id, parsed.data.subcategoryId || null, current?.subcategoryId ?? null);
  } catch (error) {
    if (error instanceof SubcategoryError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }

  try {
    const existing = await prisma.product.findFirst({
      where: { id: productId, vendorId: { not: null }, approvalStatus: "PENDING" },
      select: { id: true, name: true, slug: true, image: true, images: true, vendorPrice: true, status: true, vendorId: true, vendor: { select: { name: true } }, productVariants: { select: { id: true, size: true, color: true } } }
    });
    if (!existing) return NextResponse.json({ error: "Only vendor products awaiting approval can be edited here." }, { status: 404 });
    if (!hasValidVariantPricing(parsed.data.variants, parsed.data.price, existing.vendorPrice === null ? parsed.data.price : Number(existing.vendorPrice))) {
      return NextResponse.json({ error: "Each variant must retain a positive selling price and non-negative vendor earnings." }, { status: 400 });
    }

    const media = uploadedImages.map((item, position) => ({ id: randomUUID(), ...item, position }));
    const imageUrls = media.map((item) => `/api/products/${productId}/media/${item.id}`);
    const slugBase = parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
    const slug = parsed.data.name === existing.name ? existing.slug : `${slugBase || "product"}-${randomUUID().slice(0, 8)}`;
    const contentFlags = detectProductContent(parsed.data.name, productDescriptionText(parsed.data.description));
    const variants = parsed.data.variants;
    const totalStock = variants.length ? variants.reduce((total, variant) => total + variant.stock, 0) : parsed.data.stock;

    // Moving into / out of an admin moderation state (HIDDEN, SUSPENDED) records who did it,
    // remembers the previous status, and writes a ProductModerationAudit row.
    const fromStatus = existing.status;
    const toStatus = parsed.data.status;
    const entersModeration = isModeratedProductStatus(toStatus) && !isModeratedProductStatus(fromStatus);
    const leavesModeration = isModeratedProductStatus(fromStatus) && !isModeratedProductStatus(toStatus);
    const moderationData = entersModeration
      ? { hiddenAt: new Date(), hiddenBy: adminId, hiddenFromStatus: fromStatus }
      : leavesModeration
        ? { hiddenAt: null, hiddenBy: null, hiddenReason: null, hiddenFromStatus: null }
        : {};

    await prisma.$transaction(async (transaction) => {
      if (fromStatus !== toStatus && (isModeratedProductStatus(fromStatus) || isModeratedProductStatus(toStatus))) {
        const admin = await transaction.user.findUnique({ where: { id: adminId }, select: { name: true, email: true } });
        await transaction.productModerationAudit.create({
          data: {
            id: randomUUID(),
            productId,
            productName: parsed.data.name,
            vendorId: existing.vendorId,
            vendorName: existing.vendor?.name ?? null,
            action: entersModeration ? `SET_${toStatus}` : leavesModeration ? "RESTORE" : `SET_${toStatus}`,
            fromStatus,
            toStatus,
            adminId,
            adminName: admin?.name ?? admin?.email ?? "Admin"
          }
        });
      }
      const currentVariants = await transaction.productVariant.findMany({
        where: { productId },
        include: { _count: { select: { cartItems: true, orderItems: true } } }
      });
      const variantKey = (variant: { attributes?: unknown; size?: string | null; color?: string | null }) => Object.entries(variantAttributes(variant))
        .map(([name, value]) => `${name.toLocaleLowerCase()}\u0000${value.toLocaleLowerCase()}`)
        .sort()
        .join("\u0001");
      for (const current of currentVariants) {
        const replacement = variants.find((variant) => variantKey(variant) === variantKey(current));
        if (replacement) {
          const attributes = variantAttributes(replacement);
          await transaction.productVariant.update({
            where: { id: current.id },
            data: {
              size: attributes.Size ?? "",
              color: attributes.Color ?? "",
              attributes,
              sku: "sku" in replacement ? replacement.sku || null : null,
              priceAdjustment: "priceAdjustment" in replacement ? replacement.priceAdjustment ?? null : null,
              stock: replacement.stock
            }
          });
          continue;
        }
        if (current._count.cartItems || current._count.orderItems) throw new Error("A product option with cart or order history cannot be removed.");
        await transaction.productVariant.delete({ where: { id: current.id } });
      }
      for (const variant of variants) {
        const exists = currentVariants.some((current) => variantKey(current) === variantKey(variant));
        if (!exists) {
          const attributes = variantAttributes(variant);
          await transaction.productVariant.create({
            data: {
              productId,
              size: attributes.Size ?? "",
              color: attributes.Color ?? "",
              attributes,
              sku: "sku" in variant ? variant.sku || null : null,
              priceAdjustment: "priceAdjustment" in variant ? variant.priceAdjustment ?? null : null,
              stock: variant.stock
            }
          });
        }
      }
      if (media.length) await transaction.productMedia.deleteMany({ where: { productId, type: "IMAGE" } });
      if (media.length) {
        await transaction.productMedia.createMany({
          data: media.map((item) => ({ id: item.id, productId, type: "IMAGE", contentType: item.contentType, data: item.data, position: item.position }))
        });
      }
      await transaction.product.update({
        where: { id: productId },
        data: {
          name: parsed.data.name,
          slug,
          categoryId: parsed.data.categoryId,
          subcategoryId,
          description: parsed.data.description,
          price: parsed.data.price,
          compareAt: parsed.data.compareAt,
          sku: parsed.data.sku,
          brand: parsed.data.brand,
          shippingWeight: parsed.data.shippingWeight,
          itemLength: parsed.data.itemLength,
          itemWidth: parsed.data.itemWidth,
          itemHeight: parsed.data.itemHeight,
          shippingLength: parsed.data.shippingLength,
          shippingWidth: parsed.data.shippingWidth,
          shippingHeight: parsed.data.shippingHeight,
          stock: totalStock,
          status: parsed.data.status,
          isActive: parsed.data.status !== "DRAFT",
          ...moderationData,
          tags: parsed.data.tags,
          variants: variants.length
            ? variants.map((variant) => variantLabel(variantAttributes(variant)))
            : currentVariants.length ? [] : undefined,
          ...(media.length ? { image: imageUrls[0], images: imageUrls } : {}),
          contactInfoMatches: contentFlags.contactInfoMatches,
          adultContentMatches: contentFlags.adultContentMatches,
          adminModifiedAt: new Date(),
          adminModifiedById: adminId
        }
      });
    });
    return NextResponse.json({ updated: true, adminModifiedAt: new Date().toISOString() });
  } catch (error) {
    if (isDuplicateSku(error)) return NextResponse.json({ error: "That SKU is already in use. Enter a unique SKU or leave it blank." }, { status: 409 });
    if (error instanceof Error && error.message.includes("cart or order history")) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Admin product edit failed.", error);
    return NextResponse.json({ error: "We could not save those product changes." }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ productId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-product-update", limit: 100, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const { productId } = await params;
  if (request.headers.get("content-type")?.includes("multipart/form-data")) {
    return saveProductEdits(request, productId, session.user.id);
  }
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Choose an approval setting." }, { status: 400 });
  try {
    const result = await prisma.$transaction(async (transaction) => {
      const current = await transaction.product.findUnique({
        where: { id: productId },
        select: { id: true, name: true, status: true, vendor: { select: { userId: true } } }
      });
      if (!current) return null;
      const approvalChanged = parsed.data.approved !== undefined;
      const product = await transaction.product.update({
        where: { id: productId },
        data: {
          ...(approvalChanged ? {
            isApproved: parsed.data.approved,
            approvalStatus: parsed.data.approved ? "APPROVED" as const : "REJECTED" as const,
            ...(parsed.data.approved ? { status: current.status === "DRAFT" ? "ACTIVE" as const : current.status } : {}),
            isActive: parsed.data.approved,
            rejectionReason: parsed.data.approved ? null : parsed.data.rejectionReason,
            reviewedAt: new Date(),
            adminModifiedAt: new Date(),
            adminModifiedById: session.user.id
          } : {}),
        },
        select: { id: true, isApproved: true, isFeatured: true, approvalStatus: true }
      });
      if (approvalChanged && current.vendor?.userId) {
        await transaction.notification.create({
          data: {
            userId: current.vendor.userId,
            title: parsed.data.approved ? "Product approved" : "Product not approved",
            message: parsed.data.approved
              ? `${current.name} has been approved and is now published.`
              : `${current.name} was not approved. Reason: ${parsed.data.rejectionReason}`
          }
        });
      }
      return product;
    });
    if (!result) return NextResponse.json({ error: "That product could not be found." }, { status: 404 });
    // Social Auto Post: approving (or featuring) a product may queue it for Facebook / Instagram / X.
    if (result.approvalStatus === "APPROVED" && parsed.data.approved === true) {
      const adminId = session.user.id;
      runAfterResponse(() => autoPostAfterApproval(prisma, [result.id], adminId));
    }
    return NextResponse.json({ product: result });
  } catch (error) {
    console.error("Admin product update failed.", error);
    return NextResponse.json({ error: "We could not update that product." }, { status: 500 });
  }
}
