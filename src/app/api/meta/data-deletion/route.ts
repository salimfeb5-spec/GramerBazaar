import { NextResponse } from "next/server";
import { rateLimitRequest } from "@/lib/api-security";
import { parseSignedRequest, processMetaDeletion } from "@/lib/meta-compliance";
import { prisma } from "@/lib/prisma";

// Meta's "Data Deletion Request Callback": form-encoded signed_request in, { url, confirmation_code } out.
export async function POST(request: Request) {
  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appSecret) return NextResponse.json({ error: "Not configured." }, { status: 503 });
  const limited = await rateLimitRequest(request, { key: "meta-data-deletion", limit: 60, windowMs: 60 * 60 * 1000 });
  if (limited) return limited;
  const form = await request.formData().catch(() => null);
  const signedRequest = form?.get("signed_request");
  const parsed = typeof signedRequest === "string" ? parseSignedRequest(signedRequest, appSecret) : null;
  if (!parsed) return NextResponse.json({ error: "Invalid signed request." }, { status: 400 });
  try {
    const { confirmationCode } = await processMetaDeletion(prisma, parsed.userId, "DATA_DELETION");
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL?.trim() || new URL(request.url).origin).replace(/\/+$/, "");
    return NextResponse.json({ url: `${siteUrl}/data-deletion?code=${confirmationCode}`, confirmation_code: confirmationCode });
  } catch (error) {
    console.error("Meta data deletion failed.", error instanceof Error ? error.name : "unexpected error");
    return NextResponse.json({ error: "Deletion could not be completed." }, { status: 500 });
  }
}
