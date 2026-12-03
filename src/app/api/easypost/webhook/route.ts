import { NextResponse } from "next/server";
import { easyPostEventFromResponse, verifyEasyPostWebhookSignature } from "@/lib/easypost";
import { applyEasyPostTracker } from "@/lib/easypost-workflow";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const rawBody = await request.text();
  const url = new URL(request.url);
  if (!verifyEasyPostWebhookSignature({
    rawBody,
    method: request.method,
    requestPath: `${url.pathname}${url.search}`,
    timestamp: request.headers.get("x-timestamp"),
    signedPath: request.headers.get("x-path"),
    signature: request.headers.get("x-hmac-signature-v2"),
    secret: process.env.EASYPOST_WEBHOOK_SECRET
  })) {
    return NextResponse.json({ error: "Webhook signature verification failed." }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Webhook payload is not valid JSON." }, { status: 400 });
  }
  try {
    const event = easyPostEventFromResponse(payload);
    if (!["tracker.created", "tracker.updated"].includes(event.description)) {
      return NextResponse.json({ received: true, ignored: true });
    }
    const result = await applyEasyPostTracker(event.result);
    return NextResponse.json({ received: true, ...result });
  } catch (error) {
    console.error("EasyPost webhook processing failed.", error);
    return NextResponse.json({ error: "EasyPost event processing failed." }, { status: 500 });
  }
}
