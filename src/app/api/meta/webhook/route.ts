import { NextResponse } from "next/server";
import { verifyWebhookSignature, webhookChallenge } from "@/lib/meta-compliance";
import { rateLimitRequest } from "@/lib/api-security";

// Subscription handshake.
export async function GET(request: Request) {
  const challenge = webhookChallenge(new URL(request.url).searchParams, process.env.META_WEBHOOK_VERIFY_TOKEN?.trim());
  if (challenge === null) return NextResponse.json({ error: "Verification failed." }, { status: 403 });
  return new NextResponse(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

// Deliveries are verified and acknowledged. Nothing here changes publishing state: posts are reconciled by the worker and health checks.
export async function POST(request: Request) {
  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appSecret) return NextResponse.json({ error: "Webhook is not configured." }, { status: 503 });
  const limited = await rateLimitRequest(request, { key: "meta-webhook", limit: 600, windowMs: 60 * 1000 });
  if (limited) return limited;
  const rawBody = await request.text();
  if (rawBody.length > 256_000 || !verifyWebhookSignature(rawBody, request.headers.get("x-hub-signature-256"), appSecret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 403 });
  }
  let entries = 0;
  try {
    const payload = JSON.parse(rawBody) as { object?: unknown; entry?: unknown };
    entries = Array.isArray(payload.entry) ? payload.entry.length : 0;
    console.info("Meta webhook received.", { object: typeof payload.object === "string" ? payload.object : "unknown", entries });
  } catch {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }
  return NextResponse.json({ received: true, entries });
}
