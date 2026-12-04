import { NextResponse } from "next/server";
import { z } from "zod";
import { phoneSchema } from "@/lib/phone";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { protectMutation } from "@/lib/api-security";
import {
  quoteShipping,
  shippingProductSelect,
  ShippingAddressIncompleteError,
  ShippingUnavailableError
} from "@/lib/checkout-shipping";
import { MARKET_COUNTRY } from "@/lib/market";
import { SHIPPING_TIERS, type ShippingTier } from "@/lib/delivery-options";

/**
 * Live shipping quote for the checkout summary.
 * The order itself is re-quoted in /api/checkout with the same rules.
 */
const quoteSchema = z.object({
  items: z.array(z.object({
    productId: z.string().min(1),
    quantity: z.number().int().min(1).max(20),
    variant: z.string().trim().min(1).max(80).optional(),
    shippingTier: z.enum(SHIPPING_TIERS).optional()
  })).min(1).max(50),
  recipientName: z.string().trim().max(100).optional(),
  phone: z.string().trim().max(30).optional(), // not used for the quote; validated at checkout
  addressLine: z.string().trim().max(250).optional(),
  addressLine2: z.string().trim().max(250).optional(),
  city: z.string().trim().max(100).optional(),
  state: z.string().trim().max(100).optional(),
  district: z.string().trim().max(100).optional(),
  postalCode: z.string().trim().max(20).optional(),
  country: z.string().trim().length(2).default(MARKET_COUNTRY)
});

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "shipping-quote", limit: 60, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  // Guests (no account) and signed-in customers can get a quote; seller/admin accounts cannot buy.
  const session = await auth();
  if (session?.user?.id && session.user.role !== "CUSTOMER") {
    return NextResponse.json({ error: "Seller, admin and affiliate accounts cannot place orders." }, { status: 403 });
  }

  const parsed = quoteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check your cart and address, then try again." }, { status: 400 });

  const quantities = new Map<string, number>();
  for (const item of parsed.data.items) quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);

  const products = await prisma.product.findMany({
    where: { id: { in: [...quantities.keys()] } },
    select: shippingProductSelect
  });
  if (products.length !== quantities.size) {
    return NextResponse.json({ error: "One or more products are no longer available." }, { status: 409 });
  }

  try {
    const tiers = new Map<string, ShippingTier>();
    for (const item of parsed.data.items) if (item.shippingTier && !tiers.has(item.productId)) tiers.set(item.productId, item.shippingTier);
    const quote = await quoteShipping(products, quantities, parsed.data, undefined, tiers);
    return NextResponse.json({
      shipping: quote.totalShippingCost,
      // Chosen delivery option per product (no internal method names).
      delivery: Object.fromEntries([...quote.lineDelivery].map(([productId, line]) => [productId, { tier: line.tier, unitFee: line.unitFee, total: line.total }])),
      tax: 0,
      freeShippingProductIds: quote.freeShippingProductIds,
      paidShippingProductIds: quote.paidShippingProductIds,
      fallbackUsed: quote.fallbackUsed
    });
  } catch (error) {
    const paidShippingProductIds = products.filter((product) => !product.shippingIncluded || product.shippingOptions.length).map((product) => product.id);
    if (error instanceof ShippingAddressIncompleteError) {
      return NextResponse.json({ error: error.message, code: "ADDRESS_INCOMPLETE", paidShippingProductIds }, { status: 400 });
    }
    if (error instanceof ShippingUnavailableError) {
      return NextResponse.json({ error: error.message, code: "SHIPPING_UNAVAILABLE", productIds: error.productIds, paidShippingProductIds }, { status: 422 });
    }
    console.error("[shipping-quote] Unexpected error.", error);
    return NextResponse.json(
{
  error:
    error instanceof Error
      ? error.message
      : JSON.stringify(error),
  code: "SHIPPING_UNAVAILABLE",
  paidShippingProductIds
},
{ status: 500 }
);
  }
}
