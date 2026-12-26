import { randomBytes } from "node:crypto";
import { currentVisitFor, recordOrderConversion } from "@/lib/analytics";
import { PAYMENT_METHODS } from "@/lib/payment-methods";
import { OrderStatus, PaymentStatus, Prisma } from "@prisma/client";
import { lineShares, supplierSnapshot } from "@/lib/supplier-payout";
import { NextResponse } from "next/server";
import { z } from "zod";
import { optionalPhoneSchema } from "@/lib/phone";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { protectMutation } from "@/lib/api-security";
import { getCommissionRate } from "@/lib/commission";
import { getStripe } from "@/lib/stripe";
import { processCustomerOrderEmailDeliveries } from "@/lib/customer-order-emails";
import { processVendorOrderEmailDeliveries } from "@/lib/vendor-order-emails";
import { notifyStaffOfOrder } from "@/lib/staff-order-notifications";
import { billingAddressSchema } from "@/lib/billing-address";
import { checkoutMarketingCartRevision, lockMarketingCart } from "@/lib/marketing-cart-revisions";
import { cookies } from "next/headers";
import { affiliateClickCookie, readAffiliateClick } from "@/lib/affiliate-click";
import { getAuthSecret } from "@/lib/auth-secret";
import { attributeAffiliateOrder } from "@/lib/affiliate-attribution";
import { recordSocialConversions } from "@/lib/social-attribution";
import { readSocialClick, socialClickCookie } from "@/lib/social-click";
import { validateAffiliateOrderAllocations } from "@/lib/affiliate-accrual";
import { variantAttributes, variantLabel, variantUnitPrice } from "@/lib/product-variants";
import { quoteShipping, shippingProductSelect, ShippingAddressIncompleteError, ShippingUnavailableError } from "@/lib/checkout-shipping";
import { createPayPalOrder } from "@/lib/paypal";
import { cancelUnpaidOrder } from "@/lib/order-payment-completion";
import { isPaymentMethodEnabled } from "@/lib/checkout-payment-config";
import { getCartPayPalAvailability, PAYPAL_UNAVAILABLE_MESSAGE } from "@/lib/vendor-payment-capability";
import { isPayPalMethod, paymentMethodLabel } from "@/lib/payment-methods";
import { getSiteUrl } from "@/lib/site-url";
import { customerOrderPath, guestCheckoutSchema, GuestCheckoutError, guestOrderToken, resolveGuestCustomer } from "@/lib/guest-checkout";
import { MARKET_COUNTRY, stripeCurrency } from "@/lib/market";
import { SHIPPING_TIERS, type ShippingTier } from "@/lib/delivery-options";
import { onCashOnDeliveryOrderPlacedForCj } from "@/lib/cj/runtime";
import { onOrderReadyForDropbazar } from "@/lib/dropbazar/runtime";
import { couponDiscount, findCoupon, INVALID_COUPON_MESSAGE } from "@/lib/coupons";

const checkoutSchema = z.object({
  items: z.array(z.object({ productId: z.string().min(1), quantity: z.number().int().min(1).max(20), variant: z.string().trim().min(1).max(80).optional(), shippingTier: z.enum(SHIPPING_TIERS).optional() })).min(1).max(50),
  recipientName: z.string().trim().min(2).max(100),
  phone: optionalPhoneSchema(),
  addressLine: z.string().trim().min(5).max(250),
  addressLine2: z.string().trim().max(250).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().max(100).optional(),
  district: z.string().trim().max(100).optional(),
  billingAddress: billingAddressSchema.optional(),
  country: z.string().trim().length(2).default(MARKET_COUNTRY),
  postalCode: z.string().trim().max(20).optional(),
  orderNotes: z.string().trim().max(1000).optional(),
  paymentMethod: z.enum(PAYMENT_METHODS),
  /** Admin → Coupon code. Validated and applied on the server (the browser only previews it). */
  couponCode: z.string().trim().max(80).optional(),
  /** Guest checkout (no signed-in account): contact details. Ignored when a customer is signed in. */
  guest: guestCheckoutSchema.optional()
});

/** Errors whose message is safe and useful to show the customer. */
class CheckoutError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
    this.name = "CheckoutError";
  }
}

const checkoutDebug = process.env.NODE_ENV !== "production" || process.env.CHECKOUT_DEBUG === "1";

function getVariantLabel(product: { productVariants: { id: string; size: string; color: string; attributes: unknown }[] }, variant?: string) {
  if (!variant) return undefined;
  const option = product.productVariants.find((entry) => entry.id === variant);
  return option ? variantLabel(variantAttributes(option)) : variant;
}

function getVariantAdjustment(product: { productVariants: { id: string; priceAdjustment: unknown }[] }, variant?: string) {
  const option = variant ? product.productVariants.find((entry) => entry.id === variant) : undefined;
  return option?.priceAdjustment == null ? 0 : Number(option.priceAdjustment);
}

async function releasePendingStripeOrder(orderId: string) {
  await prisma.$transaction(async (transaction) => {
    const cancelled = await transaction.order.updateMany({
      where: { id: orderId, status: "PENDING", paymentStatus: "PENDING" },
      data: { status: "CANCELLED" }
    });
    if (cancelled.count !== 1) return;
    const orderItems = await transaction.orderItem.findMany({ where: { orderId }, select: { productId: true, productVariantId: true, quantity: true } });
    for (const item of orderItems) {
      if (item.productVariantId) {
        await transaction.productVariant.update({ where: { id: item.productVariantId }, data: { stock: { increment: item.quantity } } });
      }
      await transaction.product.update({ where: { id: item.productId }, data: { stock: { increment: item.quantity } } });
    }
  });
}

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "checkout", limit: 8, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  // Signed-in vendors/admins/affiliates cannot buy with that account (unchanged rule).
  if (session?.user?.id && session.user.role !== "CUSTOMER") {
    return NextResponse.json({ error: "Seller, admin and affiliate accounts cannot place orders. Sign out to check out as a guest or with a customer account." }, { status: 403 });
  }

  const body: unknown = await request.json().catch(() => null);
  const parsed = checkoutSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check your delivery details and cart, then try again." }, { status: 400 });
  // Guest checkout: no account, password or email verification. Name, email, phone and the shipping
  // address are required; billing stays optional (Stripe/PayPal collect it if they need it).
  const guest = session?.user?.id ? null : parsed.data.guest ?? null;
  if (!session?.user?.id && !guest) {
    return NextResponse.json({ error: "Sign in, or continue as a guest with your name, email and phone number.", code: "GUEST_DETAILS_REQUIRED" }, { status: 401 });
  }

  const items = parsed.data.items;
  const quantities = new Map<string, number>();
  const variantQuantities = new Map<string, number>();
  for (const item of items) quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
  for (const item of items) {
    if (item.variant) variantQuantities.set(item.variant, (variantQuantities.get(item.variant) ?? 0) + item.quantity);
  }
  if ([...quantities.values()].some((quantity) => quantity > 20)) {
    return NextResponse.json({ error: "You can order at most 20 of each item." }, { status: 400 });
  }

  let stripeClient: ReturnType<typeof getStripe> | null = null;
  if (parsed.data.paymentMethod === "STRIPE") {
    if (!getSiteUrl()) {
      console.error("Card checkout needs a site URL: set NEXTAUTH_URL (or deploy on Vercel).");
      return NextResponse.json({ error: "Card checkout is temporarily unavailable. Choose another payment method." }, { status: 503 });
    }
    try {
      stripeClient = getStripe();
      const products = await prisma.product.findMany({
        where: { id: { in: [...quantities.keys()] }, status: "ACTIVE", isActive: true, isApproved: true, stock: { gt: 0 } },
        select: { id: true, vendorId: true, variants: true, productVariants: { select: { id: true, size: true, color: true, attributes: true, priceAdjustment: true, stock: true } } }
      });
      if (products.length !== quantities.size) return NextResponse.json({ error: "One or more products are no longer available." }, { status: 409 });
      const stripeProductById = new Map(products.map((product) => [product.id, product]));
      if (items.some((item) => {
        const product = stripeProductById.get(item.productId);
        if (!product) return true;
        if (product.productVariants.length) {
          const option = product.productVariants.find((variant) => variant.id === item.variant);
          return !option || option.stock < (variantQuantities.get(option.id) ?? 0);
        }
        return Boolean(item.variant && !product.variants.includes(item.variant));
      })) {
        return NextResponse.json({ error: "One or more selected product options are no longer available." }, { status: 409 });
      }
      // Vendor payout accounts are not checked here: GramerBazaar collects the card payment and each
      // vendor is paid out later through their configured payout method (Stripe, PayPal or Venmo).
    } catch (error) {
      console.error("Stripe Checkout could not be initialized.", error);
      return NextResponse.json({ error: "Card checkout is temporarily unavailable. Choose PayPal or Venmo, or try again later." }, { status: 503 });
    }
  }

  let customerId: string;
  let customerEmail: string | null;
  if (session?.user?.id) {
    customerId = session.user.id;
    customerEmail = session.user.email ?? null;
  } else if (guest) {
    try {
      customerId = await resolveGuestCustomer(guest);
      customerEmail = guest.email;
    } catch (error) {
      if (error instanceof GuestCheckoutError) return NextResponse.json({ error: error.message, code: error.code }, { status: 409 });
      console.error("Guest customer could not be prepared.", error);
      return NextResponse.json({ error: "We could not start guest checkout. Please try again." }, { status: 500 });
    }
  } else {
    return NextResponse.json({ error: "Sign in, or continue as a guest." }, { status: 401 });
  }
  const isGuestOrder = Boolean(guest);
  const orderPhone = parsed.data.phone || guest?.phone || "";

  const paymentMethod = parsed.data.paymentMethod;
  if (!isPaymentMethodEnabled(paymentMethod) || (isPayPalMethod(paymentMethod) && !getSiteUrl())) {
    return NextResponse.json({ error: `${paymentMethodLabel(paymentMethod)} is not available right now. Choose another payment method.` }, { status: 503 });
  }
  // Admin → Coupon: an entered code must exist; the discount itself is calculated inside the order transaction.
  const couponInput = parsed.data.couponCode?.trim() ?? "";
  const coupon = couponInput ? await findCoupon(prisma, couponInput) : null;
  if (couponInput && !coupon) return NextResponse.json({ error: INVALID_COUPON_MESSAGE, code: "INVALID_COUPON" }, { status: 400 });
  // PayPal / Venmo / Pay Later only when every vendor in the cart has a verified PayPal account.
  if (isPayPalMethod(paymentMethod)) {
    const availability = await getCartPayPalAvailability([...quantities.keys()]);
    if (!availability.available) {
      return NextResponse.json({ error: PAYPAL_UNAVAILABLE_MESSAGE, code: "PAYPAL_UNAVAILABLE", productIds: availability.unsupportedProductIds }, { status: 409 });
    }
  }

  let commissionRate: number;
  try {
    commissionRate = await getCommissionRate();
  } catch (error) {
    console.error("Could not load the marketplace commission.", error);
    return NextResponse.json({ error: "We could not prepare the order. Please try again." }, { status: 500 });
  }

  const reference = randomBytes(4).toString("hex").toUpperCase();
  try {
    // Shipping is quoted BEFORE the order transaction (EasyPost is a network call).
    // shippingIncluded === true → $0; false → EasyPost rate, never silently $0.
    const shippingProducts = await prisma.product.findMany({
      where: { id: { in: [...quantities.keys()] } },
      select: shippingProductSelect
    });
    // Chosen international delivery option per product (Express / Standard / Economy); default when not chosen.
    const tiers = new Map<string, ShippingTier>();
    for (const item of items) if (item.shippingTier && !tiers.has(item.productId)) tiers.set(item.productId, item.shippingTier);
    const { vendorShippingCosts, totalShippingCost, lineDelivery } = await quoteShipping(shippingProducts, quantities, parsed.data, undefined, tiers);
    const signedClick = (await cookies()).get(affiliateClickCookie)?.value;
    const secret = signedClick ? getAuthSecret() : undefined;
    if (signedClick && !secret) throw new Error("AUTH_SECRET must be configured for affiliate click attribution.");
    const affiliateClick = signedClick && secret ? readAffiliateClick(signedClick, secret) : null;
    const signedSocialClick = (await cookies()).get(socialClickCookie)?.value;
    const socialSecret = signedSocialClick ? getAuthSecret() : undefined;
    if (signedSocialClick && !socialSecret) throw new Error("AUTH_SECRET must be configured for social click attribution.");
    const socialClick = signedSocialClick && socialSecret ? readSocialClick(signedSocialClick, socialSecret) : null;
    // First-party analytics: attribute this order to the browser's current visit (traffic source).
    const analyticsVisit = await currentVisitFor(request.headers.get("cookie")?.match(/(?:^|;\s*)mub_vid=([^;]+)/)?.[1] ?? null).catch(() => null);
    const runCheckoutTransaction = () => prisma.$transaction(async (transaction) => {
      await lockMarketingCart(transaction, customerId);
      const marketingCartRevisionId = await checkoutMarketingCartRevision(transaction, customerId, items);
      const products = await transaction.product.findMany({
        where: { id: { in: [...quantities.keys()] }, status: "ACTIVE", isActive: true, isApproved: true, stock: { gt: 0 } },
        select: { id: true, name: true, price: true, vendorPrice: true, stock: true, vendorId: true, variants: true, productVariants: { select: { id: true, size: true, color: true, attributes: true, priceAdjustment: true, stock: true } }, dropbazarLink: { select: { costPrice: true, variants: { select: { productVariantId: true, costPrice: true } } } }, dropshippingBdLink: { select: { costPrice: true } }, resellapiLink: { select: { costPrice: true, variants: { select: { productVariantId: true, costPrice: true } } } } }
      });
      if (products.length !== quantities.size) throw new CheckoutError("One or more products are no longer available.");
      const productById = new Map(products.map((product) => [product.id, product]));
      if (items.some((item) => {
        const product = productById.get(item.productId);
        if (!product) return true;
        if (product.productVariants.length) {
          const option = product.productVariants.find((variant) => variant.id === item.variant);
          return !option || option.stock < (variantQuantities.get(option.id) ?? 0);
        }
        return Boolean(item.variant && !product.variants.includes(item.variant));
      })) {
        throw new CheckoutError("One or more selected product options are no longer available.");
      }
      for (const product of products) {
        const quantity = quantities.get(product.id)!;
        if (product.stock < quantity) throw new CheckoutError(`${product.name} does not have enough stock.`);
      }
      for (const [variantId, quantity] of variantQuantities) {
        const option = products.flatMap((product) => product.productVariants).find((variant) => variant.id === variantId);
        if (!option || option.stock < quantity) throw new CheckoutError("A selected product option does not have enough stock.");
      }

      const subtotal = items.reduce((sum, item) => {
        const product = productById.get(item.productId)!;
        const unitPrice = variantUnitPrice(Number(product.price), getVariantAdjustment(product, item.variant));
        if (unitPrice <= 0) throw new CheckoutError("A selected product option has an invalid price.");
        return sum + unitPrice * item.quantity;
      }, 0);

      for (const product of products) {
        const result = await transaction.product.updateMany({
          where: { id: product.id, status: "ACTIVE", isActive: true, isApproved: true, stock: { gte: quantities.get(product.id)! } },
          data: { stock: { decrement: quantities.get(product.id)! } }
        });
        if (result.count !== 1) throw new CheckoutError(`${product.name} stock changed during checkout. Please try again.`);
      }
      for (const [variantId, quantity] of variantQuantities) {
        const result = await transaction.productVariant.updateMany({
          where: { id: variantId, stock: { gte: quantity } },
          data: { stock: { decrement: quantity } }
        });
        if (result.count !== 1) throw new CheckoutError("A selected product option changed during checkout. Please try again.");
      }

      // Coupon: discountAmount = orderTotal × percent ÷ 100; finalTotal = orderTotal − discountAmount.
      // Funded by the marketplace: item prices, vendor earnings and commissions below are unchanged.
      const { discountAmount, finalTotal: orderTotal } = coupon ? couponDiscount(subtotal + totalShippingCost, coupon.percent) : { discountAmount: 0, finalTotal: subtotal + totalShippingCost };
      if (orderTotal <= 0 && paymentMethod !== "CASH_ON_DELIVERY") throw new CheckoutError("This order is free with your coupon. Choose Cash on Delivery to place it.", 400);
      const created = await transaction.order.create({
        data: {
          orderNumber: `GB-${Date.now()}-${randomBytes(3).toString("hex").toUpperCase()}`,
          userId: customerId,
          guestCheckout: isGuestOrder,
          guestAccountRequested: guest?.createAccount === true,
          analyticsVisitorId: analyticsVisit?.visitorId ?? null,
          analyticsVisitId: analyticsVisit?.id ?? null,
          // Affiliate accounting applies to every payment GramerBazaar collects online (Stripe, PayPal, Venmo).
          affiliateAccountingEnabled: paymentMethod !== "CASH_ON_DELIVERY",
          marketingCartRevisionId,
          status: OrderStatus.PENDING,
          // Cash on delivery is a payment METHOD (stored in paymentMethod below). Its payment
          // is still PENDING until the cash is collected; PaymentStatus has no COD value.
          paymentStatus: PaymentStatus.PENDING,
          subtotal: new Prisma.Decimal(subtotal.toFixed(2)),
          shipping: new Prisma.Decimal(totalShippingCost.toFixed(2)),
          tax: new Prisma.Decimal("0.00"),
          total: new Prisma.Decimal(orderTotal.toFixed(2)),
          ...(coupon ? { discount: new Prisma.Decimal(discountAmount.toFixed(2)), couponCode: coupon.code } : {}),
          recipientName: parsed.data.recipientName,
          phone: orderPhone,
          addressLine: parsed.data.addressLine,
          addressLine2: parsed.data.addressLine2 || null,
          city: parsed.data.city,
          state: parsed.data.state || null,
          district: parsed.data.district || null,
          country: parsed.data.country.toUpperCase(),
          postalCode: parsed.data.postalCode,
          orderNotes: parsed.data.orderNotes || null,
          paymentMethod: parsed.data.paymentMethod,
          // Pay Later is funded through PayPal; cash on delivery has no online provider.
          paymentProvider: paymentMethod === "CASH_ON_DELIVERY" ? null : paymentMethod === "PAYLATER" ? "PAYPAL" : paymentMethod,
          billingAddress: { create: parsed.data.billingAddress ?? {
            name: parsed.data.recipientName,
            addressLine: parsed.data.addressLine,
            addressLine2: parsed.data.addressLine2 || null,
            city: parsed.data.city,
            state: parsed.data.state || null,
            district: parsed.data.district || null,
            postalCode: parsed.data.postalCode || null,
            country: parsed.data.country.toUpperCase()
          } },
          vendorShippingAllocations: {
            create: Array.from(vendorShippingCosts.entries()).map(([vendorId, cost]) => ({
              vendorId,
              shippingCost: new Prisma.Decimal(cost.toFixed(2))
            }))
          },
          items: {
            create: items.map((item) => {
              const product = productById.get(item.productId)!;
              const adjustment = getVariantAdjustment(product, item.variant);
              const vendorBase = product.vendorPrice === null
                ? Number(product.price) * (100 - commissionRate) / 100
                : Number(product.vendorPrice);
              const feeBase = product.vendorPrice === null
                ? Number(product.price) * commissionRate / 100
                : Number(product.price) - Number(product.vendorPrice);
              const variantId = product.productVariants.some((variant) => variant.id === item.variant) ? item.variant : null;
              // Supplier products (Dropshipping.com.bd / DropBazar BD): vendor 0, marketplace keeps the line, supplier cost snapshot.
              const supplier = supplierSnapshot(product, variantId);
              const unitPrice = Number(variantUnitPrice(Number(product.price), adjustment).toFixed(2));
              const shares = lineShares({ lineTotal: unitPrice * item.quantity, vendorShare: (vendorBase + adjustment) * item.quantity, marketplaceShare: feeBase * item.quantity, hasVendor: Boolean(product.vendorId), supplier: Boolean(supplier) });
              return {
                productId: product.id,
                ...(product.productVariants.some((variant) => variant.id === item.variant) ? { productVariantId: item.variant } : {}),
                productName: item.variant ? `${product.name} (${getVariantLabel(product, item.variant)})` : product.name,
                unitPrice: new Prisma.Decimal(variantUnitPrice(Number(product.price), adjustment).toFixed(2)),
                quantity: item.quantity,
                vendorId: product.vendorId,
                ...(lineDelivery.has(product.id) ? (() => {
                  const delivery = lineDelivery.get(product.id)!;
                  return { shippingTier: delivery.tier, shippingMethod: delivery.methodName, shippingCost: new Prisma.Decimal((delivery.unitFee * item.quantity).toFixed(2)) };
                })() : {}),
                marketplaceFee: new Prisma.Decimal(shares.marketplaceFee.toFixed(2)),
                vendorEarnings: new Prisma.Decimal(shares.vendorEarnings.toFixed(2)),
                ...(supplier ? { supplierSource: supplier.source, supplierUnitCost: new Prisma.Decimal(supplier.unitCost.toFixed(2)) } : {})
              };
            })
          }
        },
        select: { id: true, orderNumber: true, total: true, shipping: true, discount: true }
      });
      if (affiliateClick) await attributeAffiliateOrder(transaction, created.id, customerId, affiliateClick, new Date());
      if (socialClick) await recordSocialConversions(transaction, created.id, customerId, socialClick, new Date());
      if (paymentMethod !== "CASH_ON_DELIVERY" && affiliateClick) {
        await validateAffiliateOrderAllocations(transaction, created.id);
      }
      await transaction.notification.create({
        data: {
          userId: customerId,
          orderId: created.id,
          href: customerOrderPath(created.id, isGuestOrder),
          type: "ORDER_PLACED",
          title: "Order placed",
          message: `Order ${created.orderNumber} has been received and is awaiting confirmation.`
        }
      });
      if (parsed.data.paymentMethod === "CASH_ON_DELIVERY") {
        await transaction.customerOrderEmailDelivery.create({ data: { orderId: created.id } });
      }
      if (parsed.data.paymentMethod === "CASH_ON_DELIVERY") {
        const vendorItems = items.flatMap((item) => {
          const product = productById.get(item.productId)!;
          return product.vendorId ? [{ vendorId: product.vendorId, productName: product.name, quantity: item.quantity }] : [];
        });
        const vendorIds = [...new Set(vendorItems.map(({ vendorId }) => vendorId))];
        const vendors = await transaction.vendor.findMany({
          where: { id: { in: vendorIds } },
          select: { userId: true, id: true }
        });
        await transaction.notification.createMany({
          data: vendors.map((vendor) => {
            const ownItems = vendorItems.filter((item) => item.vendorId === vendor.id);
            return {
              userId: vendor.userId,
              orderId: created.id,
              href: `/vendor/orders/${created.id}`,
              title: "New order received",
              message: `Order ${created.orderNumber}: ${ownItems.map((item) => `${item.productName} × ${item.quantity}`).join(", ")}.`,
              type: "NEW_ORDER"
            };
          })
        });
        if (vendorIds.length) {
          await transaction.vendorOrderEmailDelivery.createMany({
            data: vendorIds.map((vendorId) => ({ orderId: created.id, vendorId })),
            skipDuplicates: true
          });
        }
      }
      return { created, lines: items.map((item) => ({ ...item, product: productById.get(item.productId)! })) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 20_000 });
    let checkout: Awaited<ReturnType<typeof runCheckoutTransaction>> | undefined;
    for (let attempt = 1; !checkout; attempt++) {
      try {
        checkout = await runCheckoutTransaction();
      } catch (error) {
        // P2034 = serialization conflict (another checkout touched the same rows). Safe to retry.
        if (attempt < 3 && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") continue;
        throw error;
      }
    }
    if (parsed.data.paymentMethod === "CASH_ON_DELIVERY") {
      await recordOrderConversion(checkout.created.id);
      // Supplier (CJ) items: create the supplier order now (unpaid at CJ). Never throws or blocks checkout.
      await onCashOnDeliveryOrderPlacedForCj(checkout.created.id);
      // DropBazar BD items: forward the cash-on-delivery order to DropBazar. Never throws or blocks checkout.
      await onOrderReadyForDropbazar(checkout.created.id);
      try {
        await processCustomerOrderEmailDeliveries(checkout.created.id);
      } catch (error) {
        console.error("Customer order confirmation could not be processed immediately; the delivery job will retry.", error);
      }
      try {
        await processVendorOrderEmailDeliveries(checkout.created.id);
      } catch (error) {
        console.error("Vendor new-order emails could not be processed immediately; the delivery job will retry.", error);
      }
      try {
        await notifyStaffOfOrder(checkout.created.id);
      } catch (error) {
        console.error("Staff order notification could not be processed immediately; the order cron will retry.", error);
      }
      return NextResponse.json({ order: { ...checkout.created, total: Number(checkout.created.total) }, ...(isGuestOrder ? { orderUrl: `${customerOrderPath(checkout.created.id, true)}&placed=1` } : {}) }, { status: 201 });
    }
    if (isPayPalMethod(paymentMethod)) {
      const providerName = paymentMethodLabel(paymentMethod);
      let paypalOrderId: string;
      try {
        const paypalOrder = await createPayPalOrder({
          orderId: checkout.created.id,
          orderNumber: checkout.created.orderNumber,
          totalCents: Math.round(Number(checkout.created.total) * 100),
          shippingCents: Math.round(Number(checkout.created.shipping) * 100),
          taxCents: 0,
          discountCents: Math.round(Number(checkout.created.discount) * 100),
          items: checkout.lines.map(({ product, quantity, variant }) => ({
            name: variant ? `${product.name} (${getVariantLabel(product, variant)})` : product.name,
            quantity,
            unitCents: Math.round(variantUnitPrice(Number(product.price), getVariantAdjustment(product, variant)) * 100)
          })),
          fundingSource: paymentMethod
        });
        paypalOrderId = paypalOrder.id;
      } catch (error) {
        await cancelUnpaidOrder(checkout.created.id);
        console.error(`[checkout ${reference}] ${providerName} order creation failed.`, error);
        return NextResponse.json({ error: `We could not start ${providerName} checkout. Your items were returned to inventory. (Ref ${reference})` }, { status: 502 });
      }
      const saved = await prisma.order.updateMany({
        where: { id: checkout.created.id, status: "PENDING", paymentStatus: "PENDING", paypalOrderId: null },
        data: { paypalOrderId }
      });
      if (saved.count !== 1) {
        return NextResponse.json({ error: "This order changed before checkout could start. Refresh your bag and try again." }, { status: 409 });
      }
      return NextResponse.json({
        orderId: checkout.created.id, orderNumber: checkout.created.orderNumber, paypalOrderId,
        // Guests confirm the PayPal payment and open the order with this signed token.
        ...(isGuestOrder ? { guestToken: guestOrderToken(checkout.created.id), orderUrl: `${customerOrderPath(checkout.created.id, true)}&placed=1` } : {})
      }, { status: 201 });
    }
    if (!stripeClient) throw new Error("Stripe client was not initialized.");

    let stripeSession: Awaited<ReturnType<typeof stripeClient.checkout.sessions.create>>;
    try {
      const baseUrl = getSiteUrl();
      if (!baseUrl) throw new Error("Site URL is not configured.");
      const lineItems = [
        ...checkout.lines.map(({ product, quantity, variant }) => ({
          quantity,
          price_data: {
            currency: stripeCurrency(),
            unit_amount: Math.round(variantUnitPrice(Number(product.price), getVariantAdjustment(product, variant)) * 100),
            product_data: { name: variant ? `${product.name} (${getVariantLabel(product, variant)})` : product.name }
          }
        }))
      ];
      
      // Add shipping as a separate line item if applicable
      if (Number(checkout.created.shipping) > 0) {
        lineItems.push({
          quantity: 1,
          price_data: {
            currency: stripeCurrency(),
            unit_amount: Math.round(Number(checkout.created.shipping) * 100),
            product_data: { name: "Shipping" }
          }
        });
      }
      
      // Coupon: a one-off Stripe coupon for the exact discount, so Stripe's amount_total equals the order total.
      const discountCents = Math.round(Number(checkout.created.discount) * 100);
      const stripeCoupon = discountCents > 0
        ? await stripeClient.coupons.create({ amount_off: discountCents, currency: stripeCurrency(), duration: "once", max_redemptions: 1, name: `Order ${checkout.created.orderNumber} coupon` }, { idempotencyKey: `checkout-coupon-${checkout.created.id}` })
        : null;
      stripeSession = await stripeClient.checkout.sessions.create({
        mode: "payment",
        line_items: lineItems,
        ...(stripeCoupon ? { discounts: [{ coupon: stripeCoupon.id }] } : {}),
        customer_email: customerEmail ?? undefined,
        client_reference_id: checkout.created.id,
        metadata: { orderId: checkout.created.id },
        payment_intent_data: {
          metadata: { orderId: checkout.created.id },
          transfer_group: `gramerbazaar_${checkout.created.id}`
        },
        success_url: new URL(isGuestOrder ? `${customerOrderPath(checkout.created.id, true)}&placed=1&payment=processing` : "/orders?placed=1&payment=processing", baseUrl).toString(),
        cancel_url: new URL("/checkout?cancelled=1", baseUrl).toString(),
        expires_at: Math.floor(Date.now() / 1000) + 60 * 60
      }, { idempotencyKey: `checkout-${checkout.created.id}` });
    } catch (error) {
      await releasePendingStripeOrder(checkout.created.id);
      console.error("Stripe Checkout session creation failed.", error);
      return NextResponse.json({ error: "We could not start Stripe Checkout. Your items were returned to inventory." }, { status: 502 });
    }
    if (!stripeSession.url) {
      if (stripeSession.status === "open") await stripeClient.checkout.sessions.expire(stripeSession.id);
      await releasePendingStripeOrder(checkout.created.id);
      console.error("Stripe Checkout returned a session without a redirect URL.", stripeSession.id);
      return NextResponse.json({ error: "Stripe Checkout did not return a payment link. Contact support before trying again." }, { status: 502 });
    }
    const sessionSaved = await prisma.order.updateMany({
      where: { id: checkout.created.id, status: "PENDING", paymentStatus: "PENDING", stripeCheckoutSessionId: null },
      data: { stripeCheckoutSessionId: stripeSession.id }
    });
    if (sessionSaved.count !== 1) {
      if (stripeSession.status === "open") await stripeClient.checkout.sessions.expire(stripeSession.id);
      return NextResponse.json({ error: "This order changed before checkout could start. Refresh your bag and try again." }, { status: 409 });
    }
    return NextResponse.json({ checkoutUrl: stripeSession.url }, { status: 201 });
  } catch (error) {
    if (error instanceof CheckoutError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof ShippingAddressIncompleteError) {
      return NextResponse.json({ error: error.message, code: "ADDRESS_INCOMPLETE" }, { status: 400 });
    }
    if (error instanceof ShippingUnavailableError) {
      console.error(`[checkout ${reference}] Shipping unavailable.`, { productIds: error.productIds, reason: error.reason });
      return NextResponse.json({ error: error.message, code: "SHIPPING_UNAVAILABLE", productIds: error.productIds, reference }, { status: 422 });
    }
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code
      : error instanceof Prisma.PrismaClientValidationError ? "PRISMA_VALIDATION"
      : error instanceof Prisma.PrismaClientInitializationError ? "DB_CONNECTION"
      : error instanceof Error ? error.name : "UNKNOWN";
    // Full error + stack trace in Vercel logs (search for the reference).
    console.error(`[checkout ${reference}] Checkout failed (${code}).`, {
      userId: customerId,
      guest: isGuestOrder,
      paymentMethod: parsed.data.paymentMethod,
      items: items.map(({ productId, quantity, variant, shippingTier }) => ({ productId, quantity, variant, ...(shippingTier ? { shippingTier } : {}) })),
      meta: error instanceof Prisma.PrismaClientKnownRequestError ? error.meta : undefined
    }, error);
    const busy = code === "P2034" || code === "P2028";
    // P2021 / P2022 = table / column missing: production database migrations were not applied.
    if (code === "P2021" || code === "P2022") {
      console.error(`[checkout ${reference}] DATABASE MIGRATIONS PENDING — run "npx prisma migrate deploy" on production. See /admin/payments-health.`);
    }
    return NextResponse.json({
      error: busy
        ? `The store is busy finishing another order. Please try again in a moment. (Ref ${reference})`
        : `We could not place your order. Please try again or contact support with reference ${reference}.`,
      reference,
      code,
      ...(checkoutDebug && error instanceof Error ? { detail: error.message, stack: error.stack } : {})
    }, { status: busy ? 503 : 500 });
  }
}
