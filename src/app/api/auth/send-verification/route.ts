import { NextResponse } from "next/server";
import { z } from "zod";
import { protectMutation } from "@/lib/api-security";
import { accountActionUrl, isEmailDeliveryConfigured, sendAccountEmail } from "@/lib/account-email";
import { createAccountToken } from "@/lib/account-tokens";
import { prisma } from "@/lib/prisma";

const requestSchema = z.object({ email: z.string().trim().email().max(254) });

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "send-verification", limit: 5, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  if (!isEmailDeliveryConfigured()) return NextResponse.json({ error: "Account email delivery is not configured." }, { status: 503 });
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });

  try {
    const user = await prisma.user.findUnique({
      where: { email: parsed.data.email.toLowerCase() },
      select: { id: true, email: true, emailVerified: true, isActive: true }
    });
    if (user?.email && user.isActive && !user.emailVerified) {
      const token = await createAccountToken(user.id, "EMAIL_VERIFICATION", user.email);
      await sendAccountEmail(
        user.email,
        "Verify your GramerBazaar account",
        accountActionUrl("/verify-email", token),
        "Please verify your email address to activate your GramerBazaar account."
      );
    }
    return NextResponse.json({ requested: true });
  } catch (error) {
    console.error("Verification email could not be sent.", error);
    return NextResponse.json({ error: "We could not send a verification email. Please try again later." }, { status: 503 });
  }
}
