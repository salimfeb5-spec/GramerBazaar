import { NextResponse } from "next/server";
import { rateLimitRequest } from "@/lib/api-security";
import { readEmailOptOutToken } from "@/lib/email-layout";
import { prisma } from "@/lib/prisma";

/**
 * Weekly engagement email opt-out for vendors (signed link, no sign-in needed).
 * Handles the mail app "one-click unsubscribe" POST and the form on /vendor/email-preferences.
 */
export async function POST(request: Request) {
  const blocked = await rateLimitRequest(request, { key: "vendor-email-preferences", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const url = new URL(request.url);
  const contentType = request.headers.get("content-type") ?? "";
  const form = contentType.includes("form") ? await request.formData().catch(() => null) : null;
  const token = url.searchParams.get("token") ?? String(form?.get("token") ?? "");
  const enable = form?.get("action") === "on";
  const vendorId = readEmailOptOutToken("vendor-engagement", token);
  if (!vendorId) return NextResponse.json({ error: "This link is invalid." }, { status: 400 });
  await prisma.vendor.updateMany({ where: { id: vendorId }, data: { engagementEmailsEnabled: enable } });
  if (form?.get("action")) return NextResponse.redirect(new URL(`/vendor/email-preferences?token=${encodeURIComponent(token)}&saved=${enable ? "on" : "off"}`, request.url), 303);
  return NextResponse.json({ unsubscribed: !enable });
}
