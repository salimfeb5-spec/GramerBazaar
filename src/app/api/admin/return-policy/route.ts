import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { getReturnRefundPolicy } from "@/lib/return-policy";
import { isAdminRole } from "@/lib/admin-roles";

const policySchema = z.object({
  customerFaultRefundPercent: z.number().min(0).max(100),
  vendorHandlingFeePercent: z.number().min(0).max(100),
  marketplaceProcessingFeePercent: z.number().min(0).max(100)
}).refine((policy) =>
  Math.round((policy.customerFaultRefundPercent + policy.vendorHandlingFeePercent + policy.marketplaceProcessingFeePercent) * 100) === 10000,
{ message: "Refund, vendor handling, and marketplace processing percentages must add up to 100%." });

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-return-policy", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = policySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Enter a valid return policy." }, { status: 400 });
  const { customerFaultRefundPercent, vendorHandlingFeePercent, marketplaceProcessingFeePercent } = parsed.data;
  try {
    await prisma.$transaction([
      prisma.siteSetting.upsert({
        where: { key: "return_customer_fault_refund_percent" },
        update: { value: customerFaultRefundPercent.toString() },
        create: { key: "return_customer_fault_refund_percent", value: customerFaultRefundPercent.toString() }
      }),
      prisma.siteSetting.upsert({
        where: { key: "return_vendor_handling_fee_percent" },
        update: { value: vendorHandlingFeePercent.toString() },
        create: { key: "return_vendor_handling_fee_percent", value: vendorHandlingFeePercent.toString() }
      }),
      prisma.siteSetting.upsert({
        where: { key: "return_marketplace_processing_fee_percent" },
        update: { value: marketplaceProcessingFeePercent.toString() },
        create: { key: "return_marketplace_processing_fee_percent", value: marketplaceProcessingFeePercent.toString() }
      })
    ]);
    return NextResponse.json(await getReturnRefundPolicy());
  } catch (error) {
    console.error("Return refund policy update failed.", error);
    return NextResponse.json({ error: "We could not update the return refund policy." }, { status: 500 });
  }
}
