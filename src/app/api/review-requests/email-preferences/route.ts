import { NextResponse } from "next/server";
import { rateLimitRequest } from "@/lib/api-security";
import { readEmailOptOutToken } from "@/lib/email-layout";
import { prisma } from "@/lib/prisma";

/** "Don't ask me for reviews" (signed link from the email; also the mail app one-click unsubscribe). */
export async function POST(request: Request) {
  const blocked = await rateLimitRequest(request, { key: "review-email-preferences", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const url = new URL(request.url);
  const form = (request.headers.get("content-type") ?? "").includes("form") ? await request.formData().catch(() => null) : null;
  const token = url.searchParams.get("token") ?? String(form?.get("token") ?? "");
  const enable = form?.get("action") === "on";
  const userId = readEmailOptOutToken("review-requests", token);
  if (!userId) return NextResponse.json({ error: "This link is invalid." }, { status: 400 });
  await prisma.user.updateMany({ where: { id: userId }, data: { reviewRequestEmailsEnabled: enable } });
  if (form?.get("action")) return NextResponse.redirect(new URL(`/review/email-preferences?token=${encodeURIComponent(token)}&saved=${enable ? "on" : "off"}`, request.url), 303);
  return NextResponse.json({ unsubscribed: !enable });
}
