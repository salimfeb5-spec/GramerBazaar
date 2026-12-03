import { NextResponse } from "next/server";
import { z } from "zod";
import { protectMutation } from "@/lib/api-security";
import { accountActionUrl, isEmailDeliveryConfigured, sendAccountEmail } from "@/lib/account-email";
import { createAccountToken } from "@/lib/account-tokens";
import { requestPasswordReset } from "@/lib/password-reset-request";
import { prisma } from "@/lib/prisma";
import { sendGuestAccountInvite } from "@/lib/guest-checkout";

const requestSchema = z.object({ email: z.string().trim().email().max(254) });

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "forgot-password", limit: 5, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  if (!isEmailDeliveryConfigured()) {
    console.error("Password reset request rejected because SMTP delivery is not configured.");
    return NextResponse.json({ error: "Password reset is temporarily unavailable. Please contact support." }, { status: 503 });
  }

  // Guest checkout customers have no password yet: send the "create your password" link instead.
  const guest = await prisma.user.findUnique({ where: { email: parsed.data.email.toLowerCase() }, select: { id: true, isGuest: true } }).catch(() => null);
  if (guest?.isGuest) {
    await sendGuestAccountInvite(guest.id).catch((error: unknown) => console.error("Guest account invite failed.", error));
    return NextResponse.json({ requested: true });
  }

  const result = await requestPasswordReset(parsed.data.email.toLowerCase(), {
    findAccount: (email) => prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, passwordHash: true }
    }),
    sendResetEmail: async (user) => {
      const token = await createAccountToken(user.id, "PASSWORD_RESET");
      await sendAccountEmail(
        user.email,
        "Reset your GramerBazaar password",
        accountActionUrl("/reset-password", token),
        "We received a request to reset your GramerBazaar password."
      );
    },
    invalidateUnsentToken: async (userId) => {
      await prisma.accountToken.deleteMany({ where: { userId, purpose: "PASSWORD_RESET" } });
    },
    reportError: (message, error) => console.error(message, error)
  });
  return NextResponse.json(result);
}
