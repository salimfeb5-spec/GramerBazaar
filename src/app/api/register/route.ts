import { hash } from "bcryptjs";
import { NextResponse } from "next/server";
import { protectMutation } from "@/lib/api-security";
import { accountActionUrl, isEmailDeliveryConfigured, sendAccountEmail } from "@/lib/account-email";
import { createAccountToken } from "@/lib/account-tokens";
import { prisma } from "@/lib/prisma";
import { sendRegistrationVerification } from "@/lib/registration-email";
import { createVerificationWaitProof, verificationWaitCookie, verificationWaitSeconds } from "@/lib/verification-wait";
import { registrationSchema } from "@/lib/registration-schema";
import { sendGuestAccountInvite } from "@/lib/guest-checkout";

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "register", limit: 5, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const body: unknown = await request.json().catch(() => null);
  const parsed = registrationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Use a valid email and a password with at least 10 characters, including uppercase, lowercase, and a number." }, { status: 400 });
  }

  try {
    const email = parsed.data.email.toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, isGuest: true } });
    if (existing?.isGuest && parsed.data.accountType === "CUSTOMER") {
      // Checked out as a guest before: the owner of the email sets the password from an emailed link,
      // so nobody else can claim those orders. The guest orders are then linked to the account.
      if (isEmailDeliveryConfigured()) await sendGuestAccountInvite(existing.id).catch((error: unknown) => console.error("Guest account invite failed.", error));
      return NextResponse.json({ error: "You've checked out with this email before. We emailed you a link to create your password — your past orders will be linked to your account." }, { status: 409 });
    }
    if (existing) return NextResponse.json({ error: "An account with that email already exists." }, { status: 409 });
    const user = await prisma.user.create({
      data: { name: parsed.data.name, email, role: parsed.data.accountType, passwordHash: await hash(parsed.data.password, 12), registrationCountry: parsed.data.country?.toUpperCase(), registrationState: parsed.data.state || null, registrationDistrict: parsed.data.district || null, marketingEmailsEnabled: parsed.data.marketingEmailsEnabled, marketingPreferenceEvents: { create: { enabled: parsed.data.marketingEmailsEnabled, source: "REGISTRATION" } } }
    });
    const verificationEmailSent = await sendRegistrationVerification(isEmailDeliveryConfigured(), async () => {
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
    console.error("Could not register user.", error);
    return NextResponse.json({ error: "We could not complete registration. Please try again or contact support if the problem continues." }, { status: 500 });
  }
}
