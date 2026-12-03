import { NextResponse } from "next/server";
import { z } from "zod";
import { MarketingDeliveryError, sendMarketingEmail } from "@/lib/marketing-resend";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation } from "@/lib/social-admin-api";
import { buildEngagementEmail, loadVendorEngagementSettings, newTrackingId, runVendorEngagement, saveVendorEngagementSettings, subjectForWeek } from "@/lib/vendor-engagement";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("settings"), enabled: z.boolean() }),
  z.object({ action: z.literal("run") }),
  z.object({ action: z.literal("test") })
]);

/** Admin → Marketing → Vendor Engagement: switch on/off, run now, send a test to yourself. */
export async function POST(request: Request) {
  const { session, response } = await guardAdminMutation(request, "admin-vendor-engagement", 30);
  if (response) return response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const input = parsed.data;
  if (input.action === "settings") {
    const current = await loadVendorEngagementSettings(prisma);
    await saveVendorEngagementSettings(prisma, { ...current, enabled: input.enabled });
    return NextResponse.json({ enabled: input.enabled });
  }
  if (input.action === "run") {
    const settings = await loadVendorEngagementSettings(prisma);
    if (!settings.enabled) return NextResponse.json({ error: "Turn on weekly vendor emails first." }, { status: 409 });
    return NextResponse.json(await runVendorEngagement(prisma, { limit: 50 }));
  }
  const admin = await prisma.user.findUnique({ where: { id: session.user.id }, select: { email: true, name: true } });
  if (!admin?.email) return NextResponse.json({ error: "Your admin account has no email address." }, { status: 409 });
  const trackingId = newTrackingId("ve");
  const sample = buildEngagementEmail({ vendorName: admin.name ?? "Vendor", storeName: "Sample Store", productCount: 12, activeCount: 10, pendingCount: 2, subject: subjectForWeek(), trackingId, vendorId: "sample" });
  try {
    await sendMarketingEmail({ to: admin.email, subject: `[Test] ${subjectForWeek()}`, html: sample.html, text: sample.text, idempotencyKey: `vendor-engagement-test-${trackingId}`, marketingEmailId: trackingId });
    return NextResponse.json({ sent: admin.email });
  } catch (error) {
    return NextResponse.json({ error: error instanceof MarketingDeliveryError ? error.message : "The test email could not be sent." }, { status: 502 });
  }
}
