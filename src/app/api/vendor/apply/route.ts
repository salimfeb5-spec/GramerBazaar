import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { isAdminRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { protectMutation } from "@/lib/api-security";
import { validateVendorShippingAddress, vendorAddressErrorSummary } from "@/lib/vendor-shipping-address";
import { resolveSellDestination } from "@/lib/vendor-onboarding";

const applicationSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().min(20).max(1000),
  countryCode: z.enum(["US", "BD", "IN", "PK", "CA", "GB", "AU"]),
  // Ship-from address: all required (EasyPost needs street, city, state, ZIP, country).
  city: z.string().trim().max(100),
  state: z.string().trim().max(100),
  district: z.string().trim().max(100).optional(),
  addressLine: z.string().trim().max(250),
  addressLine2: z.string().trim().max(250).optional(),
  postalCode: z.string().trim().max(20)
});

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "vendor-apply", limit: 5, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in before applying to sell." }, { status: 401 });
  if (session.user.role === "AFFILIATE") return NextResponse.json({ error: "Affiliate accounts cannot apply for a seller profile." }, { status: 403 });
  // Admin accounts never get a vendor profile.
  if (isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin accounts cannot open a seller profile." }, { status: 403 });
  const account = await prisma.user.findUnique({ where: { id: session.user.id }, select: { passwordHash: true, emailVerified: true } });
  if (!account) return NextResponse.json({ error: "Your account could not be found." }, { status: 404 });
  if (account.passwordHash && !account.emailVerified) {
    return NextResponse.json({ error: "Verify your email before applying to sell. Request a verification email or contact support." }, { status: 403 });
  }
  const raw: unknown = await request.json().catch(() => null);
  // Bangladesh only: the country is fixed whatever the client sends.
  const parsed = applicationSchema.safeParse(raw && typeof raw === "object" ? { ...raw, countryCode: "BD" } : raw);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return NextResponse.json({
      error: field === "name" || field === "description"
        ? "Enter a shop name and a description of at least 20 characters."
        : "Complete your shipping address: Street Address, City, State, ZIP Code and Country are required."
    }, { status: 400 });
  }
  const addressErrors = validateVendorShippingAddress({ ...parsed.data, country: parsed.data.countryCode });
  if (Object.keys(addressErrors).length) {
    return NextResponse.json({ error: vendorAddressErrorSummary(addressErrors), fieldErrors: addressErrors }, { status: 400 });
  }
  // Onboarding is one-time: a second submit (double click, back button, stale tab) never creates a
  // duplicate profile — it just sends the seller on to their dashboard / first product.
  const existing = await prisma.vendor.findUnique({ where: { userId: session.user.id }, select: { id: true } });
  if (existing) {
    return NextResponse.json({ applied: true, alreadyExists: true, redirectTo: await resolveSellDestination(session.user.id, session.user.role) });
  }

  const slugBase = parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  try {
    await prisma.$transaction([
      prisma.vendor.create({
        data: {
          userId: session.user.id,
          name: parsed.data.name,
          slug: `${slugBase || "shop"}-${session.user.id.slice(-6)}`,
          description: parsed.data.description,
          countryCode: parsed.data.countryCode,
          country: { US: "United States", BD: "Bangladesh", IN: "India", PK: "Pakistan", CA: "Canada", GB: "United Kingdom", AU: "Australia" }[parsed.data.countryCode],
          city: parsed.data.city,
          state: parsed.data.state,
          district: parsed.data.district || null,
          addressLine: parsed.data.addressLine,
          addressLine2: parsed.data.addressLine2 || null,
          postalCode: parsed.data.postalCode
        }
      }),
      prisma.user.update({ where: { id: session.user.id }, data: { role: "VENDOR" } })
    ]);
    return NextResponse.json({ applied: true, redirectTo: "/vendor/products/new" }, { status: 201 });
  } catch (error) {
    // Two submits racing: Vendor.userId is @unique, so the loser lands here — treat it as done.
    if ((error as { code?: string })?.code === "P2002") {
      const created = await prisma.vendor.findUnique({ where: { userId: session.user.id }, select: { id: true } });
      if (created) return NextResponse.json({ applied: true, alreadyExists: true, redirectTo: await resolveSellDestination(session.user.id, "VENDOR") });
    }
    console.error("Vendor application failed.", error);
    return NextResponse.json({ error: "We could not submit your seller application. Please try again." }, { status: 500 });
  }
}
