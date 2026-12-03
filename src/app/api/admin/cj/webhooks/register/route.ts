import { NextResponse } from "next/server";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { cjOperationsBlocked } from "@/lib/cj/control";
import { cjLog } from "@/lib/cj/log";
import { cjCall, describeCjError } from "@/lib/cj/service";
import { prisma } from "@/lib/prisma";
import { cjWebhookUrl } from "@/lib/cj/webhook";

export async function POST(request: Request) {
  const guard = await guardCjAdmin(request, "webhooks", { limit: 20 });
  if ("response" in guard) return guard.response;
  const blocked = await cjOperationsBlocked(prisma);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });
  const url = cjWebhookUrl();
  if (!url) return NextResponse.json({ error: "Set CJ_WEBHOOK_BASE_URL (or NEXT_PUBLIC_SITE_URL) to the public https:// address of this site." }, { status: 400 });
  const topic = { type: "ENABLE", callbackUrls: [url] };
  try {
    await cjCall("/webhook/set", { method: "POST", body: { product: topic, stock: topic, order: topic, logistics: topic } });
    await prisma.cjConnection.update({ where: { id: "default" }, data: { webhooksRegisteredAt: new Date() } });
    await cjLog("AUDIT", "INFO", `Registered CJ webhooks (product, stock, order, logistics) → ${url}.`, { actorId: guard.session.user.id });
    return NextResponse.json({ ok: true, url });
  } catch (error) {
    await cjLog("WEBHOOK", "ERROR", `Webhook registration failed: ${describeCjError(error)}`, { actorId: guard.session.user.id });
    return NextResponse.json({ error: describeCjError(error) }, { status: 502 });
  }
}
