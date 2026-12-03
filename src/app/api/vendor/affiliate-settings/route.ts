import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { vendorAffiliateSettingsSchema } from "@/lib/vendor-affiliate-settings";

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "vendor-affiliate-settings", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "VENDOR") {
    return NextResponse.json({ error: "Only signed-in sellers can manage affiliate settings." }, { status: 403 });
  }
  const parsed = vendorAffiliateSettingsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Enter a valid affiliate commission percentage." }, { status: 400 });
  }
  try {
    const updated = await prisma.vendor.updateMany({
      where: { userId: session.user.id },
      data: {
        affiliateProgramEnabled: parsed.data.enabled,
        affiliateCommissionPercent: new Prisma.Decimal(parsed.data.commissionPercent.toFixed(2))
      }
    });
    if (updated.count !== 1) return NextResponse.json({ error: "Your seller profile was not found." }, { status: 404 });
    return NextResponse.json({ enabled: parsed.data.enabled, commissionPercent: parsed.data.commissionPercent });
  } catch (error) {
    console.error("Vendor affiliate settings update failed.", error);
    return NextResponse.json({ error: "We could not save your affiliate settings." }, { status: 500 });
  }
}
