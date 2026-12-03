/**
 * Guest checkout: customers can buy without creating an account.
 *
 * A guest order belongs to a "guest" User (isGuest = true, no password, not signed in) keyed by the
 * email entered at checkout, so every existing order workflow (payment confirmation, shipping,
 * delivery, refunds, returns, notifications to both email addresses) keeps working unchanged.
 * Repeat guest orders with the same email share that guest User, so when the customer later sets a
 * password (from an emailed link — proving they own the email) their whole order history is linked.
 *
 * Guests open their order with a signed link (/order-status/<id>?t=<token>) sent in every email.
 * Email and phone are visible to admins only; vendors see the name and shipping address.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAuthSecret } from "@/lib/auth-secret";
import { createAccountToken } from "@/lib/account-tokens";
import { accountActionUrl, sendAccountEmail } from "@/lib/account-email";

/** Guest contact details collected on the checkout page. */
export const guestCheckoutSchema = z.object({
  name: z.string().trim().min(2, "Enter your full name.").max(100),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
  phone: z.string().trim().min(7, "Enter a phone number.").max(30).regex(/^[0-9+().\-\s]+$/, "Enter a valid phone number.")
    .refine((value) => value.replace(/\D/g, "").length >= 7, "Enter a valid phone number."),
  createAccount: z.boolean().default(false)
});
export type GuestCheckoutDetails = z.infer<typeof guestCheckoutSchema>;

export const GUEST_ACCOUNT_EXISTS_MESSAGE = "An account already uses this email. Sign in to check out — or use “Forgot password” if you need a new password.";

export class GuestCheckoutError extends Error {
  constructor(message: string, readonly code: "ACCOUNT_EXISTS" | "ACCOUNT_UNAVAILABLE") {
    super(message);
    this.name = "GuestCheckoutError";
  }
}

function tokenSecret() {
  const secret = getAuthSecret();
  if (!secret) throw new Error("AUTH_SECRET must be configured for guest order links.");
  return secret;
}

/** Capability token for one guest order (order page, PayPal confirmation). Not guessable, never expires. */
export function guestOrderToken(orderId: string) {
  return createHmac("sha256", tokenSecret()).update(`guest-order:${orderId}`).digest("base64url");
}

export function verifyGuestOrderToken(orderId: string, token: string | null | undefined) {
  if (!token || token.length > 100) return false;
  const expected = Buffer.from(guestOrderToken(orderId));
  const actual = Buffer.from(token);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Path where a guest views an order (signed). */
export function guestOrderPath(orderId: string) {
  return `/order-status/${encodeURIComponent(orderId)}?t=${guestOrderToken(orderId)}`;
}

/** Customer-facing order link: account order page, or the signed guest page for guests. */
export function customerOrderPath(orderId: string, isGuest: boolean) {
  return isGuest ? guestOrderPath(orderId) : `/orders/${orderId}`;
}

/** Same as customerOrderPath, looking the customer up. */
export async function customerOrderPathFor(userId: string, orderId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { isGuest: true } });
  return customerOrderPath(orderId, user?.isGuest === true);
}

/**
 * The guest User for this email: reused for repeat guest orders, created otherwise.
 * An email that belongs to a real account (customer, vendor, admin, affiliate) must sign in instead.
 */
export async function resolveGuestCustomer(details: GuestCheckoutDetails): Promise<string> {
  const email = details.email.toLowerCase();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, isGuest: true, isActive: true, deletedAt: true, role: true } });
    if (existing) {
      if (!existing.isGuest || existing.role !== "CUSTOMER") throw new GuestCheckoutError(GUEST_ACCOUNT_EXISTS_MESSAGE, "ACCOUNT_EXISTS");
      if (!existing.isActive || existing.deletedAt) throw new GuestCheckoutError("We cannot accept orders for this email. Please contact support.", "ACCOUNT_UNAVAILABLE");
      return existing.id;
    }
    try {
      const created = await prisma.user.create({
        data: {
          email,
          name: details.name,
          phone: details.phone,
          role: "CUSTOMER",
          isGuest: true,
          // Guest checkout is not marketing consent.
          marketingEmailsEnabled: false
        },
        select: { id: true }
      });
      return created.id;
    } catch (error) {
      // Two checkouts with the same new email at once: the other one created it — read it again.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    }
  }
  throw new Error("Guest customer could not be created.");
}

const GUEST_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Email a "create your password" link to a guest. The password is chosen on the link page
 * (/reset-password?welcome=1), so only the owner of the email can turn guest orders into an account.
 */
export async function sendGuestAccountInvite(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, isGuest: true, isActive: true } });
  if (!user?.email || !user.isGuest || !user.isActive) return false;
  const token = await createAccountToken(userId, "PASSWORD_RESET", undefined, GUEST_INVITE_TTL_MS);
  await sendAccountEmail(
    user.email,
    "Create your GramerBazaar account",
    accountActionUrl("/reset-password", token, { welcome: "1" }),
    "Create your GramerBazaar password to see all your orders, track deliveries and request returns in one place. Your past guest orders will be linked to your account. This link works for 7 days."
  );
  return true;
}
