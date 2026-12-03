import { NextResponse } from "next/server";
import { rateLimitRequest } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { unsubscribeTokenUserId, verifyMarketingUnsubscribeToken } from "@/lib/marketing-unsubscribe";

export async function POST(request: Request) {
  const blocked = await rateLimitRequest(request, { key: "marketing-unsubscribe", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const token = new URL(request.url).searchParams.get("token") ?? "";
  const userId = unsubscribeTokenUserId(token);
  if (!userId) return NextResponse.json({ error: "This unsubscribe link is invalid." }, { status: 400 });
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, role: true } });
    if (!user?.email || user.role !== "CUSTOMER" || !verifyMarketingUnsubscribeToken(token, userId, user.email)) {
      return NextResponse.json({ error: "This unsubscribe link is invalid or no longer active." }, { status: 400 });
    }
    await prisma.$transaction(async (transaction) => {
      const updated = await transaction.user.updateMany({
        where: { id: userId, email: user.email, role: "CUSTOMER", marketingEmailsEnabled: true },
        data: { marketingEmailsEnabled: false }
      });
      if (updated.count) await transaction.marketingPreferenceEvent.create({ data: { userId, enabled: false, source: "UNSUBSCRIBE_LINK" } });
    });
    return NextResponse.json({ unsubscribed: true });
  } catch (error) {
    console.error("Marketing unsubscribe failed.", error);
    return NextResponse.json({ error: "Could not unsubscribe. Please try again." }, { status: 500 });
  }
}
