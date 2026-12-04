import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { hash } from "bcryptjs";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { getAuthSecret } from "@/lib/auth-secret";
import { getCommissionRate } from "@/lib/commission";
import { calculateProductPricing } from "@/lib/product-pricing";
import { detectProductContent } from "@/lib/product-content-moderation";
import { hasValidVariantPricing, productVariantsSchema, variantAttributes, variantLabel } from "@/lib/product-variants";
import { productDescriptionSchema, productDescriptionText } from "@/lib/rich-text";
import { isUploadedFile, uploadedImage, type UploadedMedia } from "@/lib/uploaded-media";
import { validateVendorShippingAddress, vendorAddressErrorSummary } from "@/lib/vendor-shipping-address";
import { ADMIN_ROLES } from "@/lib/admin-roles";
import { MARKET_COUNTRY, MARKET_CURRENCY } from "@/lib/market";

/**
 * /vendor/join — account + seller profile + first product from one page.
 * New accounts confirm their email with a 6-digit code first (the same proof the normal registration
 * gets from its verification link), so the vendor can be signed in automatically. The product is saved
 * as Pending Approval (status DRAFT, approvalStatus PENDING) exactly like /vendor/products/new.
 */

export const joinCodePurpose = "VENDOR_JOIN";
const codeLifetimeMs = 15 * 60 * 1000;
const maxCodeAttempts = 5;

const passwordSchema = z.string().min(10).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/);
const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const countryNames = { US: "United States", BD: "Bangladesh", IN: "India", PK: "Pakistan", CA: "Canada", GB: "United Kingdom", AU: "Australia" } as const;

function codeHash(email: string, code: string) {
  const secret = getAuthSecret();
  if (!secret) throw new Error("AUTH_SECRET is required.");
  return createHmac("sha256", secret).update(`vendor-join-code:${email}:${code}`).digest("hex");
}

/** Creates a code for the email (unless one was sent in the last 45 seconds) and returns it for sending. */
export async function issueJoinCode(prisma: PrismaClient, rawEmail: string, now = new Date()) {
  const parsed = emailSchema.safeParse(rawEmail);
  if (!parsed.success) return { ok: false as const, status: 400, error: "Enter a valid email address." };
  const email = parsed.data;
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, isGuest: true } });
  if (existing && !existing.isGuest) return { ok: false as const, status: 409, error: "An account with this email already exists. Sign in first, then come back to this page." };
  if (existing?.isGuest) return { ok: false as const, status: 409, error: "You've checked out with this email before. Create your password from the link in your order email (or “Forgot password”), sign in, then come back to this page." };
  const recent = await prisma.pendingEmailCode.findFirst({ where: { email, purpose: joinCodePurpose, createdAt: { gt: new Date(now.getTime() - 45_000) } }, select: { id: true } });
  if (recent) return { ok: false as const, status: 429, error: "A code was just sent. Wait a moment before requesting another." };
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await prisma.$transaction([
    prisma.pendingEmailCode.updateMany({ where: { email, purpose: joinCodePurpose, consumedAt: null }, data: { consumedAt: now } }),
    prisma.pendingEmailCode.create({ data: { email, purpose: joinCodePurpose, codeHash: codeHash(email, code), expiresAt: new Date(now.getTime() + codeLifetimeMs) } })
  ]);
  return { ok: true as const, email, code, minutes: codeLifetimeMs / 60_000 };
}

/** Checks (without using up) the latest code; wrong attempts count against a limit of 5. */
export async function checkJoinCode(prisma: PrismaClient, email: string, code: string, now = new Date()) {
  const stored = await prisma.pendingEmailCode.findFirst({
    where: { email, purpose: joinCodePurpose, consumedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
    select: { id: true, codeHash: true, attempts: true }
  });
  if (!stored) return { ok: false as const, error: "The code expired. Request a new code." };
  if (stored.attempts >= maxCodeAttempts) return { ok: false as const, error: "Too many wrong codes. Request a new code." };
  const expected = Buffer.from(stored.codeHash);
  const actual = Buffer.from(codeHash(email, code.trim()));
  if (!/^\d{6}$/.test(code.trim()) || expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    await prisma.pendingEmailCode.update({ where: { id: stored.id }, data: { attempts: { increment: 1 } } });
    return { ok: false as const, error: "That code is not correct." };
  }
  return { ok: true as const, codeId: stored.id };
}

// ---- Form parsing ----------------------------------------------------------------------------

const accountSchema = z.object({
  fullName: z.string().trim().min(2, "Enter your full name.").max(80),
  email: emailSchema,
  password: passwordSchema,
  confirmPassword: z.string(),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from your email.")
}).refine((value) => value.password === value.confirmPassword, { path: ["confirmPassword"], message: "Passwords do not match." });

const shopSchema = z.object({
  businessName: z.string().trim().max(100).optional().default(""),
  countryCode: z.enum(["US", "BD", "IN", "PK", "CA", "GB", "AU"]).default(MARKET_COUNTRY as "BD"),
  addressLine: z.string().trim().max(250),
  city: z.string().trim().max(100),
  state: z.string().trim().max(100),
  postalCode: z.string().trim().max(20)
});

const productSchema = z.object({
  name: z.string().trim().min(3, "Product name needs at least 3 characters.").max(120),
  categoryId: z.string().min(1, "Choose a category."),
  description: productDescriptionSchema,
  vendorPrice: z.number({ message: "Enter a price." }).positive("Enter a price above ৳0.").max(10000000),
  shippingIncluded: z.boolean(),
  stock: z.number().int().min(0).max(100000),
  variants: productVariantsSchema,
  shippingWeight: z.number().positive().max(100000).optional(),
  shippingLength: z.number().positive().max(100000).optional(),
  shippingWidth: z.number().positive().max(100000).optional(),
  shippingHeight: z.number().positive().max(100000).optional(),
  weightUnit: z.enum(["g", "kg", "lb"]).default("lb"),
  lengthUnit: z.enum(["CM", "FT", "IN"]).default("IN")
});

export type JoinFieldErrors = Partial<Record<string, string>>;
export type ParsedJoin = {
  account: z.infer<typeof accountSchema> | null;
  shop: z.infer<typeof shopSchema>;
  product: z.infer<typeof productSchema>;
  images: UploadedMedia[];
};

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};
const optionalNumber = (form: FormData, key: string) => {
  const value = text(form, key).trim();
  return value ? Number(value) : undefined;
};

export async function parseJoinForm(form: FormData, needsAccount: boolean): Promise<{ ok: true; data: ParsedJoin } | { ok: false; error: string; fieldErrors: JoinFieldErrors }> {
  const fieldErrors: JoinFieldErrors = {};
  const note = (issues: z.core.$ZodIssue[], prefix = "") => {
    for (const issue of issues) {
      const key = `${prefix}${String(issue.path[0] ?? "form")}`;
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
  };

  let account: z.infer<typeof accountSchema> | null = null;
  if (needsAccount) {
    const parsed = accountSchema.safeParse({ fullName: text(form, "fullName"), email: text(form, "email"), password: text(form, "password"), confirmPassword: text(form, "confirmPassword"), code: text(form, "code") });
    if (parsed.success) account = parsed.data;
    else note(parsed.error.issues.map((issue) => issue.path[0] === "password" ? { ...issue, message: "Use at least 10 characters with uppercase, lowercase and a number." } : issue.path[0] === "email" ? { ...issue, message: "Enter a valid email address." } : issue));
  }

  const shop = shopSchema.safeParse({ businessName: text(form, "businessName"), countryCode: MARKET_COUNTRY /* Bangladesh only: fixed on the join form */, addressLine: text(form, "addressLine"), city: text(form, "city"), state: text(form, "state"), postalCode: text(form, "postalCode") });
  if (!shop.success) note(shop.error.issues);
  const addressErrors = validateVendorShippingAddress({ addressLine: text(form, "addressLine"), city: text(form, "city"), state: text(form, "state"), postalCode: text(form, "postalCode"), country: text(form, "countryCode") || MARKET_COUNTRY });
  for (const [field, message] of Object.entries(addressErrors)) if (!fieldErrors[field]) fieldErrors[field] = message;

  let variants: unknown = [];
  const rawVariants = text(form, "variants");
  if (rawVariants) {
    try { variants = JSON.parse(rawVariants); } catch { fieldErrors.variants = "Variants could not be read."; }
  }
  const rawStock = text(form, "stock").trim();
  const product = productSchema.safeParse({
    name: text(form, "name"), categoryId: text(form, "categoryId"), description: text(form, "description"),
    vendorPrice: text(form, "vendorPrice").trim() ? Number(text(form, "vendorPrice")) : undefined,
    shippingIncluded: text(form, "shippingIncluded") === "true",
    stock: rawStock ? Number(rawStock) : 0,
    variants,
    shippingWeight: optionalNumber(form, "shippingWeight"), shippingLength: optionalNumber(form, "shippingLength"),
    shippingWidth: optionalNumber(form, "shippingWidth"), shippingHeight: optionalNumber(form, "shippingHeight"),
    weightUnit: text(form, "weightUnit") || "lb", lengthUnit: text(form, "lengthUnit") || "IN"
  });
  if (!product.success) note(product.error.issues);
  if (product.success && !product.data.shippingIncluded && !(product.data.shippingWeight && product.data.shippingLength && product.data.shippingWidth && product.data.shippingHeight)) {
    fieldErrors.shippingWeight = "Shipping is not included, so enter the package weight, length, width and height (customers are charged shipping from these).";
  }
  if (product.success && !hasValidVariantPricing(product.data.variants, product.data.vendorPrice)) fieldErrors.variants = "Each variant must keep a price above ৳0.";

  const files = form.getAll("images");
  const images: UploadedMedia[] = [];
  if (files.some((file) => !(file instanceof File)) || files.filter(isUploadedFile).length > 7) fieldErrors.images = "Upload up to 7 photos.";
  else {
    try {
      for (const file of files.filter(isUploadedFile)) images.push(await uploadedImage(file));
    } catch (error) {
      fieldErrors.images = error instanceof Error ? error.message : "The photo could not be read.";
    }
    if (!images.length && !fieldErrors.images) fieldErrors.images = "Add at least one product photo.";
  }

  if (Object.keys(fieldErrors).length || !shop.success || !product.success) {
    const first = Object.values(fieldErrors)[0];
    const summary = Object.keys(addressErrors).length ? vendorAddressErrorSummary(addressErrors) : first ?? "Check the highlighted fields.";
    return { ok: false, error: summary, fieldErrors };
  }
  return { ok: true, data: { account, shop: shop.data, product: product.data, images } };
}

// ---- Creation ------------------------------------------------------------------------------

const slugify = (value: string, max: number) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, max);

/**
 * Creates (or, for a signed-in Google/Facebook user, upgrades) the account, the seller profile and the
 * pending product in one transaction, so a failure leaves nothing half-created.
 */
export async function createJoinedVendor(prisma: PrismaClient, data: ParsedJoin, options: { existingUserId?: string; codeId?: string; now?: Date }) {
  const now = options.now ?? new Date();
  const category = await prisma.category.findUnique({ where: { id: data.product.categoryId }, select: { id: true } });
  if (!category) return { ok: false as const, status: 400, error: "Choose an available category.", fieldErrors: { categoryId: "Choose an available category." } };
  const commissionRate = await getCommissionRate();
  const pricing = calculateProductPricing(data.product.vendorPrice, commissionRate);
  const passwordHash = data.account ? await hash(data.account.password, 12) : null;
  const contentFlags = detectProductContent(data.product.name, productDescriptionText(data.product.description));

  return prisma.$transaction(async (transaction) => {
    let userId = options.existingUserId ?? null;
    let fullName = "";
    if (data.account) {
      if (options.codeId) {
        const consumed = await transaction.pendingEmailCode.updateMany({ where: { id: options.codeId, consumedAt: null }, data: { consumedAt: now } });
        if (consumed.count !== 1) return { ok: false as const, status: 409, error: "The code was already used. Request a new code.", fieldErrors: { code: "Request a new code." } };
      }
      const taken = await transaction.user.findUnique({ where: { email: data.account.email }, select: { id: true } });
      if (taken) return { ok: false as const, status: 409, error: "An account with this email already exists. Sign in first.", fieldErrors: { email: "Already registered." } };
      fullName = data.account.fullName;
      const user = await transaction.user.create({
        data: {
          name: fullName, email: data.account.email, emailVerified: now, role: "VENDOR", passwordHash,
          registrationCountry: data.shop.countryCode, registrationState: data.shop.state || null,
          marketingPreferenceEvents: { create: { enabled: true, source: "REGISTRATION" } }
        },
        select: { id: true }
      });
      userId = user.id;
    } else if (userId) {
      const user = await transaction.user.findUnique({ where: { id: userId }, select: { name: true, role: true, vendor: { select: { id: true } } } });
      if (!user || user.vendor) return { ok: false as const, status: 409, error: "This account already has a seller profile. Open your Vendor Dashboard to add products.", fieldErrors: {} };
      if (user.role !== "CUSTOMER") return { ok: false as const, status: 403, error: "This account type cannot open a shop.", fieldErrors: {} };
      fullName = user.name ?? "";
      await transaction.user.update({ where: { id: userId }, data: { role: "VENDOR" } });
    }
    if (!userId) return { ok: false as const, status: 400, error: "Create an account first.", fieldErrors: {} };

    const storeName = data.shop.businessName || `${fullName.split(" ")[0] || "My"}'s Store`;
    const vendor = await transaction.vendor.create({
      data: {
        userId, name: storeName, slug: `${slugify(storeName, 60) || "shop"}-${userId.slice(-6)}`,
        countryCode: data.shop.countryCode, country: countryNames[data.shop.countryCode],
        addressLine: data.shop.addressLine, city: data.shop.city, state: data.shop.state, postalCode: data.shop.postalCode
      },
      select: { id: true, name: true }
    });

    const productId = randomUUID();
    const media = data.images.map((image, position) => ({ id: randomUUID(), ...image, position }));
    const imageUrls = media.map((item) => `/api/products/${productId}/media/${item.id}`);
    const stock = data.product.variants.length ? data.product.variants.reduce((total, variant) => total + variant.stock, 0) : data.product.stock;
    const allocated = await transaction.$queryRaw<{ sku: string }[]>`SELECT allocate_product_sku(${vendor.name}) AS sku`;
    if (!allocated[0]?.sku) throw new Error("Product SKU allocation returned no SKU.");
    const product = await transaction.product.create({
      data: {
        id: productId, name: data.product.name, description: data.product.description,
        price: pricing.listingPrice, vendorPrice: pricing.vendorPrice, shippingIncluded: data.product.shippingIncluded,
        stock, sku: allocated[0].sku,
        shippingWeight: data.product.shippingWeight, shippingLength: data.product.shippingLength, shippingWidth: data.product.shippingWidth, shippingHeight: data.product.shippingHeight,
        weightUnit: data.product.weightUnit, lengthUnit: data.product.lengthUnit, widthUnit: data.product.lengthUnit, heightUnit: data.product.lengthUnit,
        categoryId: data.product.categoryId, image: imageUrls[0], images: imageUrls,
        variants: data.product.variants.map((variant) => variantLabel(variantAttributes(variant))),
        slug: `${slugify(data.product.name, 70) || "product"}-${randomUUID().slice(0, 8)}`,
        vendorId: vendor.id, currency: MARKET_CURRENCY, isActive: true, isApproved: false, approvalStatus: "PENDING", status: "DRAFT",
        contactInfoMatches: contentFlags.contactInfoMatches, adultContentMatches: contentFlags.adultContentMatches, imageModerationStatus: "NOT_REVIEWED"
      },
      select: { id: true, name: true, slug: true }
    });
    if (data.product.variants.length) {
      await transaction.productVariant.createMany({
        data: data.product.variants.map((variant) => {
          const attributes = variantAttributes(variant);
          return { id: randomUUID(), productId, size: attributes.Size ?? "", color: attributes.Color ?? "", attributes, sku: variant.sku || null, priceAdjustment: variant.priceAdjustment ?? null, stock: variant.stock };
        })
      });
    }
    await transaction.productMedia.createMany({
      data: media.map((item) => ({ id: item.id, productId, type: "IMAGE" as const, contentType: item.contentType, data: item.data, position: item.position })) satisfies Prisma.ProductMediaCreateManyInput[]
    });
    const admins = await transaction.user.findMany({ where: { role: { in: [...ADMIN_ROLES] }, isActive: true }, select: { id: true } });
    if (admins.length) {
      await transaction.notification.createMany({
        data: admins.map((admin) => ({ userId: admin.id, title: "New vendor joined", message: `${vendor.name} joined from the Sell page and submitted “${product.name}” for review.`, href: "/admin/vendors" }))
      });
    }
    return { ok: true as const, userId, vendorId: vendor.id, productId: product.id, productName: product.name };
  }, { timeout: 30_000 });
}
