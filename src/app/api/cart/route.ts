import { productDimensions } from "@/lib/product-dimensions";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { productImageUrl } from "@/lib/media-urls";
import { prisma } from "@/lib/prisma";
import { lockMarketingCart, updateMarketingCartRevision } from "@/lib/marketing-cart-revisions";
import { variantAttributes } from "@/lib/product-variants";
import { productDescriptionText } from "@/lib/rich-text";
import { SHIPPING_TIERS } from "@/lib/delivery-options";
import { deliveryOptionViews, deliveryOptionSelect } from "@/lib/delivery-options-server";

const updateSchema = z.object({
  items: z.array(z.object({
    productId: z.string().min(1),
    quantity: z.number().int().min(1).max(20),
    variant: z.string().trim().min(1).max(80).optional(),
    shippingTier: z.enum(SHIPPING_TIERS).optional()
  })).max(50)
});

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function getCartItems(userId: string) {
  const rows = await prisma.cartItem.findMany({
    where: { userId },
    include: {
      productVariant: { select: { id: true, size: true, color: true, stock: true } },
      product: {
        include: {
          category: { select: { name: true } },
          productVariants: { select: { id: true, size: true, color: true, attributes: true, sku: true, priceAdjustment: true, stock: true }, orderBy: [{ size: "asc" }, { color: "asc" }] },
          reviews: { where: { status: "APPROVED" }, select: { rating: true } },
          shippingOptions: { select: deliveryOptionSelect }
        }
      }
    },
    orderBy: { createdAt: "asc" }
  });
  return rows.map(({ product, quantity, variantKey, shippingTier }) => ({
    product: {
      id: product.id,
      name: product.name,
      description: productDescriptionText(product.description),
      category: product.category.name,
      price: Number(product.price),
      dimensions: productDimensions(product),
      rating: product.reviews.length ? product.reviews.reduce((sum, review) => sum + review.rating, 0) / product.reviews.length : 0,
      reviewCount: product.reviews.length,
      image: productImageUrl(product.id, product.image),
      variants: product.variants,
      variantInventory: product.productVariants.map((variant) => ({
        ...variant,
        attributes: variantAttributes(variant),
        priceAdjustment: variant.priceAdjustment === null ? null : Number(variant.priceAdjustment)
      })),
      status: product.status,
      ...(product.shippingOptions.length ? { deliveryOptions: deliveryOptionViews(product.shippingOptions) } : {})
    },
    quantity,
    ...(variantKey ? { variant: variantKey } : {}),
    ...(shippingTier ? { shippingTier } : {})
  }));
}

export async function GET() {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "CUSTOMER") return respond({ error: "A signed-in customer account is required." }, 403);
  try {
    return respond({ items: await getCartItems(session.user.id) });
  } catch (error) {
    console.error("Customer cart could not be loaded.", error);
    return respond({ error: "We could not load your saved cart." }, 500);
  }
}

export async function PUT(request: Request) {
  const blocked = await protectMutation(request, { key: "customer-cart-update", limit: 120, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "CUSTOMER") return respond({ error: "A signed-in customer account is required." }, 403);
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return respond({ error: "Provide valid cart items and quantities." }, 400);

  const combinationKeys = parsed.data.items.map((item) => `${item.productId}\u0000${item.variant ?? ""}`);
  if (new Set(combinationKeys).size !== combinationKeys.length) return respond({ error: "Each product option can appear only once in the cart." }, 400);
  const quantitiesByProduct = new Map<string, number>();
  const quantitiesByVariant = new Map<string, number>();
  for (const item of parsed.data.items) {
    quantitiesByProduct.set(item.productId, (quantitiesByProduct.get(item.productId) ?? 0) + item.quantity);
    if (item.variant) quantitiesByVariant.set(item.variant, (quantitiesByVariant.get(item.variant) ?? 0) + item.quantity);
  }

  try {
    const products = await prisma.product.findMany({
      where: { id: { in: [...quantitiesByProduct.keys()] }, status: "ACTIVE", isActive: true, isApproved: true, stock: { gt: 0 } },
      include: { productVariants: { select: { id: true, stock: true } } }
    });
    if (products.length !== quantitiesByProduct.size) return respond({ error: "One or more products are no longer available." }, 409);
    const productById = new Map(products.map((product) => [product.id, product]));
    for (const item of parsed.data.items) {
      const product = productById.get(item.productId);
      if (!product) return respond({ error: "One or more products are no longer available." }, 409);
      if (product.productVariants.length) {
        const variant = product.productVariants.find((option) => option.id === item.variant);
        if (!variant || variant.stock < (quantitiesByVariant.get(variant.id) ?? 0)) {
          return respond({ error: "A selected product option is unavailable or out of stock." }, 409);
        }
      } else if (product.variants.length && (!item.variant || !product.variants.includes(item.variant))) {
        return respond({ error: "Choose an available product option." }, 409);
      } else if (item.variant && !product.variants.includes(item.variant)) {
        return respond({ error: "That product option is no longer available." }, 409);
      }
    }
    for (const [productId, quantity] of quantitiesByProduct) {
      const product = productById.get(productId);
      if (!product || quantity > 20 || quantity > product.stock) {
        return respond({ error: "A product does not have enough inventory for that quantity." }, 409);
      }
    }

    await prisma.$transaction(async (transaction) => {
      await lockMarketingCart(transaction, session.user.id);
      await transaction.cartItem.deleteMany({ where: { userId: session.user.id } });
      if (parsed.data.items.length) {
        await transaction.cartItem.createMany({
          data: parsed.data.items.map((item) => ({
            id: randomUUID(),
            userId: session.user.id,
            productId: item.productId,
            productVariantId: productById.get(item.productId)?.productVariants.some((variant) => variant.id === item.variant) ? item.variant : null,
            variantKey: item.variant ?? "",
            quantity: item.quantity,
            shippingTier: item.shippingTier ?? null
          }))
        });
      }
      await updateMarketingCartRevision(transaction, session.user.id, parsed.data.items);
    });
    return respond({ items: await getCartItems(session.user.id) });
  } catch (error) {
    console.error("Customer cart could not be saved.", error);
    return respond({ error: "We could not save your cart." }, 500);
  }
}

export async function DELETE(request: Request) {
  const blocked = await protectMutation(request, { key: "customer-cart-clear", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "CUSTOMER") return respond({ error: "A signed-in customer account is required." }, 403);
  try {
    await prisma.$transaction(async (transaction) => {
      await lockMarketingCart(transaction, session.user.id);
      await transaction.cartItem.deleteMany({ where: { userId: session.user.id } });
      await updateMarketingCartRevision(transaction, session.user.id, []);
    });
    return respond({ cleared: true });
  } catch (error) {
    console.error("Customer cart could not be cleared.", error);
    return respond({ error: "We could not clear your saved cart." }, 500);
  }
}
