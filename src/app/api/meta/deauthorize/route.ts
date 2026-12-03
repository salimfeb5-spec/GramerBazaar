import { NextResponse } from "next/server";
import { rateLimitRequest } from "@/lib/api-security";
import { parseSignedRequest, processMetaDeletion } from "@/lib/meta-compliance";
import { prisma } from "@/lib/prisma";

// Meta's "Deauthorize Callback": the user removed the app, so tokens must stop working immediately.
export async function POST(request: Request) {
  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appSecret) return NextResponse.json({ error: "Not configured." }, { status: 503 });
  const limited = await rateLimitRequest(request, { key: "meta-deauthorize", limit: 60, windowMs: 60 * 60 * 1000 });
  if (limited) return limited;
  const form = await request.formData().catch(() => null);
  const signedRequest = form?.get("signed_request");
  const parsed = typeof signedRequest === "string" ? parseSignedRequest(signedRequest, appSecret) : null;
  if (!parsed) return NextResponse.json({ error: "Invalid signed request." }, { status: 400 });
  try {
    await processMetaDeletion(prisma, parsed.userId, "DEAUTHORIZE");
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Meta deauthorize failed.", error instanceof Error ? error.name : "unexpected error");
    return NextResponse.json({ error: "Deauthorization could not be completed." }, { status: 500 });
  }
}
