import { NextResponse } from "next/server";
import { Prisma, type ReturnCaseStatus } from "@prisma/client";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { isAdminRole } from "@/lib/admin-roles";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { auditReturnCase, isCustomerFaultReason, notifyAdmins, notifyReturnParties, requestStripeRefund, settleSuccessfulReturnRefund } from "@/lib/return-workflow";
import { customerFaultRefundLimit } from "@/lib/return-policy";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("message"), body: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal("returnTracking"), trackingNumber: z.string().trim().min(3).max(100) }),
  z.object({ action: z.enum(["review", "approve", "reject"]), comments: z.string().trim().max(2000).optional() }),
  z.object({ action: z.literal("requestInformation"), body: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal("markReceived"), refundAmount: z.number().positive().max(10000000).optional() }),
  z.object({ action: z.literal("refund"), amount: z.number().positive().max(10000000) }),
  z.object({ action: z.literal("prepareReplacement"), replacementCost: z.number().min(0).max(10000000).optional() }),
  z.object({ action: z.literal("shipReplacement"), trackingNumber: z.string().trim().min(3).max(100) }),
  z.object({ action: z.literal("markReplacementDelivered") }),
  z.object({ action: z.literal("close") }),
  z.object({ action: z.literal("reopen"), reason: z.string().trim().min(5).max(1000) }),
  z.object({ action: z.literal("retryTransferReversal") })
]);

type Role = "CUSTOMER" | "VENDOR" | "ADMIN";

export async function PATCH(request: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const blocked = await protectMutation(request, { key: "return-case-action", limit: 50, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !(["CUSTOMER", "VENDOR"].includes(session.user.role) || isAdminRole(session.user.role))) {
    return NextResponse.json({ error: "Sign in to manage this return case." }, { status: 401 });
  }
  const body: unknown = await request.json().catch(() => null);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid return-case action." }, { status: 400 });
  const { caseId } = await params;
  const returnCase = await prisma.returnCase.findUnique({
    where: { id: caseId },
    include: {
      order: { select: { orderNumber: true, currency: true } },
      vendor: { select: { userId: true } },
      orderItem: { select: { unitPrice: true, quantity: true } }
    }
  });
  if (!returnCase) return NextResponse.json({ error: "Return case not found." }, { status: 404 });
  // Both admin roles (owner and second admin) act as "ADMIN" in the return workflow.
  const role = (isAdminRole(session.user.role) ? "ADMIN" : session.user.role) as Role;
  const isCustomer = role === "CUSTOMER" && returnCase.customerId === session.user.id;
  const isVendor = role === "VENDOR" && returnCase.vendor?.userId === session.user.id;
  const isAdmin = role === "ADMIN";
  if (!isCustomer && !isVendor && !isAdmin) return NextResponse.json({ error: "You cannot access this return case." }, { status: 403 });
  const action = parsed.data.action;

  if (action === "message") {
    if (returnCase.status.endsWith("_CLOSED")) return NextResponse.json({ error: "This case is closed." }, { status: 409 });
    await prisma.$transaction([
      prisma.returnMessage.create({ data: { caseId, senderId: session.user.id, body: parsed.data.body } }),
      prisma.returnCaseAudit.create({ data: { caseId, actorId: session.user.id, action: "MESSAGE_ADDED" } })
    ]);
    await notifyReturnParties(caseId, "Return case update", `A participant added a message to case ${caseId} for order ${returnCase.order.orderNumber}.`);
    return NextResponse.json({ updated: true });
  }

  if (action === "returnTracking") {
    if (!isCustomer || returnCase.requestType !== "RETURN" || returnCase.status !== "RETURN_APPROVED") {
      return NextResponse.json({ error: "Return tracking can be added by the customer after the return is approved." }, { status: 409 });
    }
    await prisma.returnCase.update({ where: { id: caseId }, data: { returnTrackingNumber: parsed.data.trackingNumber, status: "RETURN_SHIPPED" } });
    await auditReturnCase(caseId, session.user.id, "RETURN_SHIPPED", { trackingNumber: parsed.data.trackingNumber });
    await notifyReturnParties(caseId, "Return shipped", `The customer shipped the return for order ${returnCase.order.orderNumber}.`);
    return NextResponse.json({ status: "RETURN_SHIPPED" });
  }

  if (isCustomer) return NextResponse.json({ error: "This action is available to the vendor or marketplace administrator." }, { status: 403 });
  if (!isVendor && !isAdmin) return NextResponse.json({ error: "Vendor or administrator access is required." }, { status: 403 });
  if (action === "retryTransferReversal") {
    if (!isAdmin) return NextResponse.json({ error: "Administrator access is required to retry a payout reconciliation." }, { status: 403 });
    const refund = await prisma.stripeRefundRecord.findFirst({
      where: { caseId, status: "succeeded", transferReversalStatus: "FAILED" },
      orderBy: { createdAt: "desc" },
      select: { id: true }
    });
    if (!refund) return NextResponse.json({ error: "There is no failed vendor-transfer reversal to retry." }, { status: 409 });
    try {
      const result = await settleSuccessfulReturnRefund(refund.id, getStripe());
      await auditReturnCase(caseId, session.user.id, "TRANSFER_REVERSAL_RETRIED", { status: result.reversalStatus });
      if (result.reversalStatus === "REVERSED") {
        await notifyAdmins("Vendor transfer reversal recovered", `An administrator retried and completed the Stripe transfer reversal for return case ${caseId}.`);
        await notifyReturnParties(caseId, "Refund reconciliation updated", "The vendor payout reversal associated with this refund has been completed.");
      }
      if (result.reversalStatus === "FAILED") {
        return NextResponse.json({ error: "Stripe could not reverse the vendor transfer. Review the saved failure details and retry after resolving the Stripe issue." }, { status: 502 });
      }
      return NextResponse.json({ reversalStatus: result.reversalStatus });
    } catch (error) {
      console.error("Could not retry vendor transfer reversal.", error);
      return NextResponse.json({ error: "The payout reversal could not be retried. Review Stripe and try again." }, { status: 502 });
    }
  }
  if (action === "reopen") {
    if (!isAdmin) return NextResponse.json({ error: "Only an administrator can reopen a resolved case." }, { status: 403 });
    if (!returnCase.status.endsWith("_CLOSED") && !returnCase.status.endsWith("_REJECTED") && returnCase.status !== "REFUNDED") {
      return NextResponse.json({ error: "Only a resolved case can be reopened." }, { status: 409 });
    }
    const hasSucceededRefund = await prisma.stripeRefundRecord.findFirst({
      where: { caseId, status: "succeeded" },
      select: { id: true }
    });
    const nextStatus: ReturnCaseStatus = returnCase.requestType === "REPLACEMENT"
      ? "REPLACEMENT_REVIEWING"
      : hasSucceededRefund ? "RETURN_RECEIVED" : "RETURN_REVIEWING";
    await prisma.$transaction([
      prisma.returnCase.update({
        where: { id: caseId },
        data: { status: nextStatus, closedAt: null, resolutionNote: `Reopened by administrator: ${parsed.data.reason}` }
      }),
      prisma.returnCaseAudit.create({
        data: { caseId, actorId: session.user.id, action: "CASE_REOPENED", details: { reason: parsed.data.reason, previousStatus: returnCase.status } }
      })
    ]);
    await notifyReturnParties(caseId, "Case reopened", `An administrator reopened your ${returnCase.requestType.toLowerCase()} case for order ${returnCase.order.orderNumber}. Reason: ${parsed.data.reason}`);
    return NextResponse.json({ status: nextStatus });
  }
  if (returnCase.status.endsWith("_CLOSED") || returnCase.status.endsWith("_REJECTED") || returnCase.status === "REFUNDED") {
    return NextResponse.json({ error: "This case is already resolved." }, { status: 409 });
  }

  const nextStatus: Partial<Record<z.infer<typeof actionSchema>["action"], ReturnCaseStatus>> = {
    message: returnCase.status,
    reopen: returnCase.status,
    returnTracking: "RETURN_SHIPPED",
    refund: returnCase.status,
    review: returnCase.requestType === "RETURN" ? "RETURN_REVIEWING" : "REPLACEMENT_REVIEWING",
    approve: returnCase.requestType === "RETURN" ? "RETURN_APPROVED" : "REPLACEMENT_APPROVED",
    reject: returnCase.requestType === "RETURN" ? "RETURN_REJECTED" : "REPLACEMENT_REJECTED",
    requestInformation: returnCase.requestType === "RETURN" ? "RETURN_REVIEWING" : "REPLACEMENT_REVIEWING",
    markReceived: "RETURN_RECEIVED",
    prepareReplacement: "REPLACEMENT_PREPARING",
    shipReplacement: "REPLACEMENT_SHIPPED",
    markReplacementDelivered: "REPLACEMENT_DELIVERED",
    close: returnCase.requestType === "RETURN" ? "RETURN_CLOSED" : "REPLACEMENT_CLOSED"
  };
  const targetStatus = nextStatus[action];
  if (!targetStatus) return NextResponse.json({ error: "This action is not available for the current case." }, { status: 400 });

  if (action === "markReceived" && (returnCase.requestType !== "RETURN" || returnCase.status !== "RETURN_SHIPPED")) {
    return NextResponse.json({ error: "Mark an approved, shipped return as received before refunding it." }, { status: 409 });
  }
  if (["review", "approve", "reject", "requestInformation"].includes(action)) {
    const requestStatus = returnCase.requestType === "RETURN" ? "RETURN_REQUESTED" : "REPLACEMENT_REQUESTED";
    const reviewStatus = returnCase.requestType === "RETURN" ? "RETURN_REVIEWING" : "REPLACEMENT_REVIEWING";
    if (returnCase.status !== requestStatus && returnCase.status !== reviewStatus) {
      return NextResponse.json({ error: "The case is not awaiting vendor review." }, { status: 409 });
    }
  }
  if (action === "prepareReplacement" && (returnCase.requestType !== "REPLACEMENT" || !["REPLACEMENT_APPROVED", "REPLACEMENT_PREPARING"].includes(returnCase.status))) {
    return NextResponse.json({ error: "Approve a replacement request before preparing it." }, { status: 409 });
  }
  if (action === "shipReplacement" && (returnCase.requestType !== "REPLACEMENT" || !["REPLACEMENT_APPROVED", "REPLACEMENT_PREPARING"].includes(returnCase.status))) {
    return NextResponse.json({ error: "Approve and prepare the replacement before shipping it." }, { status: 409 });
  }
  if (action === "markReplacementDelivered" && (returnCase.requestType !== "REPLACEMENT" || returnCase.status !== "REPLACEMENT_SHIPPED")) {
    return NextResponse.json({ error: "Only a shipped replacement can be marked delivered." }, { status: 409 });
  }
  if (action === "close" && !["RETURN_RECEIVED", "REFUNDED", "REPLACEMENT_DELIVERED"].includes(returnCase.status)) {
    return NextResponse.json({ error: "A case can be closed after its return or replacement is completed." }, { status: 409 });
  }

  if (action === "close" && returnCase.requestType === "RETURN") {
    return NextResponse.json({ error: "A return case is closed automatically after its Stripe refund succeeds." }, { status: 409 });
  }

  if (action === "refund" || action === "markReceived") {
    if (returnCase.requestType !== "RETURN") return NextResponse.json({ error: "Refunds are only available for return requests." }, { status: 409 });
    if (action === "markReceived") {
      await prisma.returnCase.update({ where: { id: caseId }, data: { status: "RETURN_RECEIVED" } });
      await auditReturnCase(caseId, session.user.id, "RETURN_RECEIVED");
    }
    const gross = Number(returnCase.orderItem.unitPrice) * returnCase.quantity;
    const defaultRefund = isCustomerFaultReason(returnCase.reason) ? await customerFaultRefundLimit(gross) : gross;
    const requestedAmount = action === "refund" ? parsed.data.amount : parsed.data.refundAmount ?? defaultRefund;
    try {
      const refund = await requestStripeRefund(caseId, requestedAmount, session.user.id, getStripe());
      await notifyReturnParties(caseId, "Refund processing", `A refund for order ${returnCase.order.orderNumber} is ${refund.status}.`);
      return NextResponse.json({ status: refund.status, refundId: refund.refundId, reversalStatus: refund.reversalStatus });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The refund could not be processed.";
      const status = message.includes("not paid through Stripe") ? 409 : 400;
      return NextResponse.json({ error: message }, { status });
    }
  }

  if (action === "shipReplacement" || action === "markReplacementDelivered") {
    await prisma.$transaction(async (transaction) => {
      await transaction.returnCase.update({
        where: { id: caseId },
        data: {
          status: targetStatus,
          ...(action === "shipReplacement" ? { replacementTrackingNumber: parsed.data.trackingNumber } : {}),
        }
      });
      if (action === "shipReplacement") {
        await transaction.financialLedgerEntry.create({
          data: {
            orderId: returnCase.orderId,
            orderItemId: returnCase.orderItemId,
            caseId,
            vendorId: returnCase.vendorId,
            accountType: "VENDOR",
            type: "REPLACEMENT",
            amount: new Prisma.Decimal(returnCase.replacementCost).negated(),
            currency: returnCase.order.currency,
            description: `Replacement shipment for ${returnCase.order.orderNumber}`,
            idempotencyKey: `replacement-shipment-${caseId}`
          }
        });
      }
      await transaction.returnCaseAudit.create({
        data: {
          caseId,
          actorId: session.user.id,
          action: targetStatus,
          details: action === "shipReplacement" ? { trackingNumber: parsed.data.trackingNumber } : {}
        }
      });
    });
  } else if (action === "requestInformation") {
    await prisma.$transaction([
      prisma.returnCase.update({ where: { id: caseId }, data: { status: targetStatus } }),
      prisma.returnMessage.create({ data: { caseId, senderId: session.user.id, body: parsed.data.body } }),
      prisma.returnCaseAudit.create({ data: { caseId, actorId: session.user.id, action: "INFORMATION_REQUESTED" } })
    ]);
  } else {
    await prisma.returnCase.update({
      where: { id: caseId },
      data: {
        status: targetStatus,
        ...(action === "prepareReplacement" && parsed.data.replacementCost !== undefined ? { replacementCost: parsed.data.replacementCost } : {}),
        ...(action === "close" || action === "reject" ? { closedAt: new Date() } : {})
      }
    });
    await auditReturnCase(caseId, session.user.id, targetStatus, {
      ...(action === "prepareReplacement" ? { replacementCost: parsed.data.replacementCost ?? 0 } : {})
    });
  }
  const title = action === "reject" ? `${returnCase.requestType === "RETURN" ? "Return" : "Replacement"} request rejected`
    : action === "approve" ? `${returnCase.requestType === "RETURN" ? "Return" : "Replacement"} request approved`
      : action === "shipReplacement" ? "Replacement shipped"
        : action === "markReplacementDelivered" ? "Replacement delivered"
          : action === "requestInformation" ? "More information requested"
            : "Return case updated";
  const notificationType = action === "approve" ? "RETURN_APPROVED" : action === "reject" ? "RETURN_REJECTED" : "ADMIN_MESSAGE";
  await notifyReturnParties(caseId, title, `Case ${caseId} for order ${returnCase.order.orderNumber} is now ${targetStatus.replaceAll("_", " ").toLowerCase()}.`, notificationType);
  return NextResponse.json({ status: targetStatus });
}
