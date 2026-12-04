import { hash } from "bcryptjs";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { protectMutation } from "@/lib/api-security";
import { accountActionUrl, isEmailDeliveryConfigured, sendAccountEmail } from "@/lib/account-email";
import { createAccountToken } from "@/lib/account-tokens";
import { prisma } from "@/lib/prisma";
import { sendRegistrationVerification } from "@/lib/registration-email";
import { registrationFallback } from "@/lib/registration-fallback";
import { createVerificationWaitProof, verificationWaitCookie, verificationWaitSeconds } from "@/lib/verification-wait";
import { registrationSchema } from "@/lib/registration-schema";
import { sendGuestAccountInvite } from "@/lib/guest-checkout";
import { MARKET_COUNTRY } from "@/lib/market";

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "register", limit: 5, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const body: unknown = await request.json().catch(() => null);
  const parsed = registrationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Use a valid email and a password with at least 10 characters, including uppercase, lowercase, and a number." }, { status: 400 });
  }

  const emailReady = isEmailDeliveryConfigured();
  const fallback = registrationFallback();
  // No email delivery + "auto": verified on creation so the account is usable right away.
  const autoVerify = !emailReady && fallback === "auto";

  try {
    const email = parsed.data.email.toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, isGuest: true } });
    if (existing?.isGuest && parsed.data.accountType === "CUSTOMER") {
      // Checked out as a guest before: the owner of the email sets the password from an emailed link,
      // so nobody else can claim those orders. The guest orders are then linked to the account.
      if (!emailReady) {
        return NextResponse.json({ error: "You've checked out with this email before. Please contact support to activate your account — your past orders will be linked to it." }, { status: 409 });
      }
      await sendGuestAccountInvite(existing.id).catch((error: unknown) => console.error("Guest account invite failed.", error));
      return NextResponse.json({ error: "You've checked out with this email before. We emailed you a link to create your password — your past orders will be linked to your account." }, { status: 409 });
    }
    if (existing) return NextResponse.json({ error: "An account with that email already exists." }, { status: 409 });

    const user = await prisma.user.create({
      data: {
        name: parsed.data.name,
        email,
        role: parsed.data.accountType,
        passwordHash: await hash(parsed.data.password, 12),
        emailVerified: autoVerify ? new Date() : null,
        // Bangladesh only: the sign-up country is fixed whatever the client sends.
        registrationCountry: MARKET_COUNTRY,
        registrationState: parsed.data.state || null,
        registrationDistrict: parsed.data.district || null,
        marketingEmailsEnabled: parsed.data.marketingEmailsEnabled,
        marketingPreferenceEvents: { create: { enabled: parsed.data.marketingEmailsEnabled, source: "REGISTRATION" } }
      },
      select: { id: true }
    });

    if (!emailReady) {
      console.warn(`Registration without email delivery: account ${user.id} ${autoVerify ? "auto-verified" : "awaits admin approval"}.`);
      return NextResponse.json(autoVerify ? { created: true, autoVerified: true } : { created: true, pendingApproval: true }, { status: 201 });
    }

    const verificationEmailSent = await sendRegistrationVerification(true, async () => {
      const token = await createAccountToken(user.id, "EMAIL_VERIFICATION", email);
      await sendAccountEmail(
        email,
        "Verify your GramerBazaar account",
        accountActionUrl("/verify-email", token),
        "Please verify your email address for your GramerBazaar account."
      );
    });
    const response = NextResponse.json({ created: true, verificationEmailSent }, { status: 201 });
    try {
      response.cookies.set(verificationWaitCookie, createVerificationWaitProof(user.id), {
        httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: verificationWaitSeconds
      });
    } catch (error) {
      console.error("Could not enable verification status tracking.", error);
    }
    return response;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "An account with that email already exists." }, { status: 409 });
    }
    console.error("Could not register user.", error);
    return NextResponse.json({ error: "We could not complete registration. Please try again or contact support if the problem continues." }, { status: 500 });
  }
}
