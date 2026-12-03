import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { protectMutation } from "@/lib/api-security";
import { logPayout } from "@/lib/payout-management";
import { logSecurityEvent } from "@/lib/security-audit";
import { isAdminRole } from "@/lib/admin-roles";

const approvalSchema = z.union([
  z.object({ approved: z.boolean() }).strict(),
  z.object({ paypalVerified: z.boolean() }).strict(),
  z.object({ hideEarningsTab: z.boolean() }).strict()
]);

export async function PATCH(request: Request, { params }: { params: Promise<{ vendorId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-vendor-update", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const { vendorId } = await params;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = approvalSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Provide an approved, paypalVerified or hideEarningsTab boolean value." }, { status: 400 });
  }
  if ("hideEarningsTab" in parsed.data) {
    // Earnings access: hide or restore the vendor's Earnings / payouts / Stripe / PayPal settings area.
    const hide = parsed.data.hideEarningsTab;
    try {
      const current = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { name: true, userId: true, hideEarningsTab: true } });
      if (!current) return NextResponse.json({ error: "Seller not found." }, { status: 404 });
      if (current.hideEarningsTab === hide) return NextResponse.json({ vendor: { id: vendorId, hideEarningsTab: hide } });
      const message = hide ? "Admin hid earnings access" : "Admin restored earnings access";
      const vendor = await prisma.$transaction(async (transaction) => {
        const updated = await transaction.vendor.update({ where: { id: vendorId }, data: { hideEarningsTab: hide }, select: { id: true, hideEarningsTab: true } });
        await logPayout(transaction, {
          idempotencyKey: `earnings-access-${vendorId}-${Date.now()}`,
          action: hide ? "EARNINGS_ACCESS_HIDDEN" : "EARNINGS_ACCESS_RESTORED",
          vendorId, actorUserId: session.user.id,
          message: `${message} for ${current.name}.`
        });
        return updated;
      });
      await logSecurityEvent(hide ? "EARNINGS_ACCESS_HIDDEN" : "EARNINGS_ACCESS_RESTORED", {
        userId: current.userId,
        detail: `${message} (${current.name}) — by ${session.user.email ?? session.user.id}`
      });
      return NextResponse.json({ vendor });
    } catch (error) {
      console.error("Vendor earnings access update failed.", error);
      return NextResponse.json({ error: "We could not update that seller." }, { status: 500 });
    }
  }
  if ("paypalVerified" in parsed.data) {
    // Verified PayPal account → PayPal / Venmo / Pay Later checkout offered for this vendor.
    const verify = parsed.data.paypalVerified;
    try {
      const current = await prisma.vendor.findUnique({ where: { id: vendorId }, select: { paypalEmail: true } });
      if (!current) return NextResponse.json({ error: "Seller not found." }, { status: 404 });
      if (verify && !current.paypalEmail) return NextResponse.json({ error: "This seller has not added a PayPal email." }, { status: 400 });
      const vendor = await prisma.vendor.update({
        where: { id: vendorId },
        data: { paypalVerifiedAt: verify ? new Date() : null },
        select: { id: true, paypalVerifiedAt: true }
      });
      await logPayout(prisma, {
        idempotencyKey: `paypal-verification-${vendorId}-${Date.now()}`,
        action: verify ? "PAYPAL_VERIFIED" : "PAYPAL_VERIFICATION_REVOKED",
        vendorId, actorUserId: session.user.id,
        message: `${verify ? "Verified" : "Revoked verification of"} PayPal account ${current.paypalEmail ?? ""}.`.trim()
      });
      return NextResponse.json({ vendor });
    } catch (error) {
      console.error("Vendor PayPal verification update failed.", error);
      return NextResponse.json({ error: "We could not update that seller." }, { status: 500 });
    }
  }
  const approved = parsed.data.approved;
  try {
    const vendor = await prisma.$transaction(async (transaction) => {
      const updated = await transaction.vendor.update({
        where: { id: vendorId },
        data: { isApproved: approved },
        select: { id: true, isApproved: true }
      });
      if (!approved) {
        await transaction.product.updateMany({ where: { vendorId }, data: { isActive: false } });
      }
      return updated;
    });
    return NextResponse.json({ vendor });
  } catch (error) {
    console.error("Vendor approval update failed.", error);
    return NextResponse.json({ error: "We could not update that seller." }, { status: 500 });
  }
}
