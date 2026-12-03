import { randomUUID } from "node:crypto";
import { scheduleVendorOrderEventEmails } from "@/lib/vendor-notification-emails";
import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { returnShippingResponsibility } from "@/lib/return-workflow";
import { uploadedImage, uploadedMp4 } from "@/lib/uploaded-media";
import { ADMIN_ROLES } from "@/lib/admin-roles";

const requestSchema = z.object({
  orderItemId: z.string().min(1).max(100),
  requestType: z.enum(["RETURN", "REPLACEMENT"]),
  reason: z.enum([
    "SIZE_PROBLEM", "WRONG_COLOR", "DISCOLORATION", "DAMAGED_ITEM", "BROKEN_ITEM",
    "MISSING_PARTS", "DEFECTIVE_PRODUCT", "RECEIVED_WRONG_ITEM", "NOT_AS_DESCRIBED",
    "ARRIVED_LATE", "CHANGED_MIND", "NO_LONGER_NEEDED", "OTHER"
  ]),
  quantity: z.coerce.number().int().min(1).max(20),
  comments: z.string().trim().max(2000).optional()
});

export async function POST(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const blocked = await protectMutation(request, { key: "return-case-create", limit: 10, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "CUSTOMER") {
    return NextResponse.json({ error: "Sign in as the customer who placed this order to request a return or replacement." }, { status: 403 });
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 35 * 1024 * 1024) return NextResponse.json({ error: "Return evidence exceeds the upload limit." }, { status: 413 });
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Submit return details using the request form." }, { status: 400 });
  }
  const parsed = requestSchema.safeParse({
    orderItemId: formData.get("orderItemId"),
    requestType: formData.get("requestType"),
    reason: formData.get("reason"),
    quantity: formData.get("quantity"),
    comments: formData.get("comments") || undefined
  });
  if (!parsed.success) return NextResponse.json({ error: "Check the selected product, reason, quantity, and comments." }, { status: 400 });
  const files = formData.getAll("evidence").filter((entry): entry is File => entry instanceof File && entry.size > 0);
  if (files.length > 5 || formData.getAll("evidence").some((entry) => !(entry instanceof File))) {
    return NextResponse.json({ error: "Attach up to five evidence files." }, { status: 400 });
  }

  const evidence: { id: string; type: "IMAGE" | "VIDEO"; contentType: string; fileName: string; data: Uint8Array<ArrayBuffer> }[] = [];
  try {
    for (const file of files) {
      const media = file.type === "video/mp4" ? await uploadedMp4(file) : await uploadedImage(file);
      evidence.push({
        id: randomUUID(),
        type: media.contentType === "video/mp4" ? "VIDEO" : "IMAGE",
        contentType: media.contentType,
        fileName: file.name.replace(/[^\w.-]/g, "_").slice(0, 120) || "return-evidence",
        data: media.data
      });
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "One or more evidence files are invalid." }, { status: 400 });
  }

  const { orderId } = await params;
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId: session.user.id },
    include: { items: { where: { id: parsed.data.orderItemId } } }
  });
  if (!order) return NextResponse.json({ error: "That order was not found in your account." }, { status: 404 });
  if (order.status !== "RETURN_WINDOW_ACTIVE" || !order.returnWindowEndsAt || order.returnWindowEndsAt <= new Date()) {
    return NextResponse.json({ error: "Returns and replacements are available only during the seven-day return window." }, { status: 409 });
  }
  const orderItem = order.items[0];
  if (!orderItem) return NextResponse.json({ error: "That product is not part of this order." }, { status: 404 });
  const caseId = randomUUID();
  const initialStatus = parsed.data.requestType === "RETURN" ? "RETURN_REQUESTED" : "REPLACEMENT_REQUESTED";
  try {
    const created = await prisma.$transaction(async (transaction) => {
      const priorCases = await transaction.returnCase.findMany({
        where: { orderItemId: orderItem.id, status: { notIn: ["RETURN_REJECTED", "REPLACEMENT_REJECTED"] } },
        select: { quantity: true }
      });
      const previouslyRequested = priorCases.reduce((sum, item) => sum + item.quantity, 0);
      if (parsed.data.quantity > orderItem.quantity - previouslyRequested) {
        throw new Error("The requested quantity exceeds the remaining eligible quantity for this order item.");
      }
      const returnCase = await transaction.returnCase.create({
        data: {
          id: caseId,
          orderId,
          orderItemId: orderItem.id,
          customerId: session.user.id,
          vendorId: orderItem.vendorId,
          requestType: parsed.data.requestType,
          reason: parsed.data.reason,
          status: initialStatus,
          quantity: parsed.data.quantity,
          comments: parsed.data.comments || null,
          shippingResponsibility: returnShippingResponsibility(parsed.data.reason),
          evidence: { createMany: { data: evidence } },
          ...(parsed.data.comments ? { messages: { create: { senderId: session.user.id, body: parsed.data.comments } } } : {})
        }
      });
      await transaction.returnCaseAudit.create({
        data: {
          caseId,
          actorId: session.user.id,
          action: "REQUEST_CREATED",
          details: { requestType: parsed.data.requestType, reason: parsed.data.reason, quantity: parsed.data.quantity, evidenceCount: evidence.length }
        }
      });
      const admins = await transaction.user.findMany({ where: { role: { in: [...ADMIN_ROLES] }, isActive: true }, select: { id: true } });
      const notifications = [
        ...(orderItem.vendorId ? await transaction.vendor.findUnique({ where: { id: orderItem.vendorId }, select: { userId: true } }).then((vendor) => vendor ? [{ userId: vendor.userId, orderId: order.id, href: "/vendor/returns" }] : []) : []),
        ...admins.map(({ id }) => ({ userId: id, orderId: undefined, href: undefined }))
      ];
      if (notifications.length) {
        await transaction.notification.createMany({
          data: notifications.map(({ userId, orderId, href }) => ({
            userId,
            orderId,
            href,
            title: parsed.data.requestType === "RETURN" ? "Return requested" : "Replacement requested",
            message: `${parsed.data.requestType === "RETURN" ? "A return" : "A replacement"} was requested for order ${order.orderNumber}.`,
            type: "RETURN_REQUEST"
          }))
        });
      }
      return returnCase;
    }, { isolationLevel: "Serializable" });
    if (orderItem.vendorId) {
      scheduleVendorOrderEventEmails({
        orderId: order.id,
        vendorIds: [orderItem.vendorId],
        event: parsed.data.requestType === "RETURN" ? "RETURN_REQUEST" : "REPLACEMENT_REQUEST",
        detail: `Reason: ${parsed.data.reason}. Quantity: ${parsed.data.quantity}.`
      });
    }
    return NextResponse.json({ caseId: created.id, status: created.status }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message.includes("remaining eligible quantity")) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("Could not create return or replacement case.", error);
    return NextResponse.json({ error: "We could not submit this request. Please try again." }, { status: 500 });
  }
}
