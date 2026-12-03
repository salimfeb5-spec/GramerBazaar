import { NextResponse } from "next/server";
import { z } from "zod";
import { MarketingDeliveryError, sendMarketingEmail } from "@/lib/marketing-resend";
import { prisma } from "@/lib/prisma";
import { buildReviewRequestEmail, loadReviewRequestSettings, reviewSubject, runReviewRequests, saveReviewRequestSettings } from "@/lib/review-requests";
import { guardAdminMutation } from "@/lib/social-admin-api";
import { newTrackingId } from "@/lib/vendor-engagement";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("settings"), enabled: z.boolean(), delayDays: z.union([z.literal(1), z.literal(3), z.literal(7)]) }),
  z.object({ action: z.literal("run") }),
  z.object({ action: z.literal("test") })
]);

/** Admin → Marketing → Review Requests: on/off, delay (1 / 3 / 7 days), run now, test email. */
export async function POST(request: Request) {
  const { session, response } = await guardAdminMutation(request, "admin-review-requests", 30);
  if (response) return response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const input = parsed.data;
  if (input.action === "settings") {
    await saveReviewRequestSettings(prisma, { enabled: input.enabled, delayDays: input.delayDays });
    return NextResponse.json({ saved: true });
  }
  if (input.action === "run") {
    const settings = await loadReviewRequestSettings(prisma);
    if (!settings.enabled) return NextResponse.json({ error: "Turn on review emails first." }, { status: 409 });
    return NextResponse.json(await runReviewRequests(prisma, { limit: 50 }));
  }
  const admin = await prisma.user.findUnique({ where: { id: session.user.id }, select: { email: true, name: true } });
  if (!admin?.email) return NextResponse.json({ error: "Your admin account has no email address." }, { status: 409 });
  const product = await prisma.product.findFirst({ where: { approvalStatus: "APPROVED", status: "ACTIVE" }, orderBy: { createdAt: "desc" }, select: { name: true, image: true } });
  const trackingId = newTrackingId("rr");
  // Sample only: the link goes to a review page that says the link is not valid (there is no real order).
  const email = buildReviewRequestEmail({ customerName: admin.name?.split(" ")[0] ?? "", orderNumber: "MUB-SAMPLE", items: [product ?? { name: "Sample product", image: null }], token: "sample-link-for-testing-only", trackingId, userId: session.user.id });
  try {
    await sendMarketingEmail({ to: admin.email, subject: `[Test] ${reviewSubject}`, html: email.html, text: email.text, idempotencyKey: `review-request-test-${trackingId}`, marketingEmailId: trackingId });
    return NextResponse.json({ sent: admin.email });
  } catch (error) {
    return NextResponse.json({ error: error instanceof MarketingDeliveryError ? error.message : "The test email could not be sent." }, { status: 502 });
  }
}
