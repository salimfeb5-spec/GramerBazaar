import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { autoPostAfterApproval } from "@/lib/social-auto-post";
import { runAfterResponse } from "@/lib/run-after-response";
import { isAdminRole } from "@/lib/admin-roles";

const bulkReviewSchema = z.object({
  productIds: z.array(z.string().min(1)).min(1).max(100).refine((ids) => new Set(ids).size === ids.length, "Selected products must be unique."),
  approved: z.boolean(),
  rejectionReason: z.string().trim().min(1).max(1000).optional()
}).strict().refine((value) => value.approved || Boolean(value.rejectionReason), {
  path: ["rejectionReason"],
  message: "Add a reason before rejecting selected products."
}).refine((value) => !value.approved || value.rejectionReason === undefined, {
  message: "A rejection reason is only valid when rejecting products."
});

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-product-bulk-review", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = bulkReviewSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Choose products to review." }, { status: 400 });

  try {
    const result = await prisma.$transaction(async (transaction) => {
      const selected = await transaction.product.findMany({
        where: { id: { in: parsed.data.productIds }, vendorId: { not: null }, approvalStatus: "PENDING" },
        select: { id: true, name: true, status: true, vendor: { select: { userId: true } } }
      });
      if (!selected.length) return null;
      const notifications: { userId: string; title: string; message: string }[] = [];
      for (const product of selected) {
        await transaction.product.update({
          where: { id: product.id },
          data: parsed.data.approved
            ? {
              isApproved: true,
              approvalStatus: "APPROVED",
              status: product.status === "DRAFT" ? "ACTIVE" : product.status,
              isActive: true,
              rejectionReason: null,
              reviewedAt: new Date(),
              adminModifiedAt: new Date(),
              adminModifiedById: session.user.id
            }
            : {
              isApproved: false,
              approvalStatus: "REJECTED",
              isActive: false,
              rejectionReason: parsed.data.rejectionReason,
              reviewedAt: new Date(),
              adminModifiedAt: new Date(),
              adminModifiedById: session.user.id
            }
        });
        if (product.vendor?.userId) {
          notifications.push({
            userId: product.vendor.userId,
            title: parsed.data.approved ? "Product approved" : "Product not approved",
            message: parsed.data.approved
              ? `${product.name} has been approved and is now published.`
              : `${product.name} was not approved. Reason: ${parsed.data.rejectionReason}`
          });
        }
      }
      if (notifications.length) await transaction.notification.createMany({ data: notifications });
      return selected.map((product) => product.id);
    });
    if (!result) return NextResponse.json({ error: "No selected products are awaiting approval." }, { status: 409 });
    if (parsed.data.approved) {
      const adminId = session.user.id;
      runAfterResponse(() => autoPostAfterApproval(prisma, result, adminId));
    }
    return NextResponse.json({ updated: true, count: result.length, approved: parsed.data.approved });
  } catch (error) {
    console.error("Bulk admin product review failed.", error);
    return NextResponse.json({ error: "We could not review the selected products." }, { status: 500 });
  }
}
