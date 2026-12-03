import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";

const linkSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("product"), id: z.string().min(1).max(100) }),
  z.object({ type: z.literal("vendor"), id: z.string().min(1).max(100) })
]);

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "affiliate-link-create", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "AFFILIATE") {
    return NextResponse.json({ error: "Affiliate sign-in is required." }, { status: 403 });
  }
  const parsed = linkSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Select a valid product or shop." }, { status: 400 });
  try {
    const target = parsed.data;
    if (target.type === "product") {
      const product = await prisma.product.findFirst({
        where: { id: target.id, isActive: true, isApproved: true, status: "ACTIVE", vendor: { isApproved: true, affiliateProgramEnabled: true } },
        select: { id: true }
      });
      if (!product) return NextResponse.json({ error: "This product is unavailable or its seller has not enabled the affiliate program." }, { status: 404 });
      const link = await prisma.affiliateLink.upsert({
        where: { userId_productId: { userId: session.user.id, productId: product.id } },
        create: { userId: session.user.id, productId: product.id, code: randomBytes(16).toString("base64url") },
        update: {},
        select: { code: true }
      });
      return NextResponse.json({ code: link.code });
    }
    const vendor = await prisma.vendor.findFirst({
      where: { id: target.id, isApproved: true, affiliateProgramEnabled: true }, select: { id: true }
    });
    if (!vendor) return NextResponse.json({ error: "This shop is unavailable or has not enabled the affiliate program." }, { status: 404 });
    const link = await prisma.affiliateLink.upsert({
      where: { userId_vendorId: { userId: session.user.id, vendorId: vendor.id } },
      create: { userId: session.user.id, vendorId: vendor.id, code: randomBytes(16).toString("base64url") },
      update: {},
      select: { code: true }
    });
    return NextResponse.json({ code: link.code });
  } catch (error) {
    console.error("Affiliate link creation failed.", error);
    return NextResponse.json({ error: "Could not create the affiliate link." }, { status: 500 });
  }
}
