import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { dropbazarLog } from "@/lib/dropbazar/log";
import { applyDropbazarStatus, type DropbazarOrderUpdate } from "@/lib/dropbazar/orders";
import { dropbazarOrderDeps } from "@/lib/dropbazar/runtime";
import { verifyDropbazarSignature } from "@/lib/dropbazar/webhook";

export const dynamic = "force-dynamic";

/**
 * DropBazar BD order webhook (order.placed, order.status_changed, order.payment_status_changed).
 * Register https://gramerbazaar.com/api/dropbazar/webhook in DropBazar → API Integration → Webhook and
 * put the signing secret it shows in DROPBAZAR_WEBHOOK_SECRET. Deduplicated by X-Webhook-Id.
 */
export async function POST(request: Request) {
  const secret = process.env.DROPBAZAR_WEBHOOK_SECRET?.trim() ?? "";
  const raw = await request.text();
  if (!secret) {
    await dropbazarLog("ERROR", "Webhook received but DROPBAZAR_WEBHOOK_SECRET is not set; ignored. The scheduled sync still updates order status.");
    return NextResponse.json({ error: "Webhook secret is not configured." }, { status: 503 });
  }
  if (!verifyDropbazarSignature(raw, request.headers.get("x-webhook-signature"), secret)) {
    await dropbazarLog("WARN", "Webhook rejected: invalid or expired signature.");
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }
  let payload: { delivery_id?: unknown; event?: unknown; data?: DropbazarOrderUpdate };
  try { payload = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  const deliveryId = (request.headers.get("x-webhook-id") ?? String(payload.delivery_id ?? "")).slice(0, 120);
  const event = typeof payload.event === "string" ? payload.event.slice(0, 60) : "unknown";

  if (deliveryId) {
    try {
      await prisma.dropbazarWebhookEvent.create({ data: { id: deliveryId, event } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return NextResponse.json({ received: true, duplicate: true });
      throw error;
    }
  }
  await prisma.dropbazarSettings.upsert({ where: { id: "default" }, create: { id: "default", lastWebhookAt: new Date() }, update: { lastWebhookAt: new Date() } });
  if (event === "webhook.test" || !payload.data) return NextResponse.json({ received: true });
  try {
    const result = await applyDropbazarStatus(dropbazarOrderDeps(), payload.data);
    if (!result.matched) await dropbazarLog("WARN", `Webhook ${event} for DropBazar order ${String(payload.data.order_number ?? payload.data.id)} matched no GramerBazaar order.`);
    return NextResponse.json({ received: true, matched: result.matched });
  } catch (error) {
    // Let DropBazar retry: forget the delivery id so the retry is processed.
    if (deliveryId) await prisma.dropbazarWebhookEvent.delete({ where: { id: deliveryId } }).catch(() => undefined);
    await dropbazarLog("ERROR", `Webhook ${event} could not be applied: ${error instanceof Error ? error.message : "error"}`);
    return NextResponse.json({ error: "Could not apply the update." }, { status: 500 });
  }
}
