import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { OtpError, sendOtp, verifyOtp } from "@/lib/security-otp";
import { earningsHiddenResponse } from "@/lib/earnings-visibility";
import { trustThisDevice } from "@/lib/payout-access";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("send") }).strict(),
  z.object({ action: z.literal("verify"), code: z.string().trim().regex(/^\d{6}$/), remember: z.boolean().default(true) }).strict()
]);

/**
 * Email OTP for the vendor payout area.
 *   { action: "send" }                       → 6-digit code to the account email (10 minutes)
 *   { action: "verify", code, remember }     → trusts this browser (30 days, or 30 minutes)
 */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "payout-access-otp", limit: 20, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "VENDOR") return NextResponse.json({ error: "Only signed-in sellers can open payout settings." }, { status: 403 });
  const hidden = await earningsHiddenResponse(session.user.id, "/api/security/payout-access");
  if (hidden) return hidden;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter the 6-digit code from the email." }, { status: 400 });
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { email: true } });
  if (!user?.email) return NextResponse.json({ error: "Your account has no email address." }, { status: 400 });
  try {
    if (parsed.data.action === "send") {
      const sent = await sendOtp(session.user.id, "PAYOUT_ACCESS", user.email);
      return NextResponse.json({ sent: true, sentTo: sent.sentTo, expiresAt: sent.expiresAt.toISOString() });
    }
    const verified = await verifyOtp(session.user.id, "PAYOUT_ACCESS", parsed.data.code);
    if (verified.target.toLowerCase() !== user.email.toLowerCase()) {
      return NextResponse.json({ error: "Your account email changed. Request a new code." }, { status: 400 });
    }
    await trustThisDevice(session.user.id, parsed.data.remember);
    return NextResponse.json({ verified: true });
  } catch (error) {
    if (error instanceof OtpError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("Payout access OTP failed.", error);
    return NextResponse.json({ error: "Verification is unavailable right now. Please try again." }, { status: 500 });
  }
}
