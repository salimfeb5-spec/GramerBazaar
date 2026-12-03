/**
 * Biometric sign-in with WebAuthn passkeys: Face ID / Touch ID (Apple), Android fingerprint / face,
 * Windows Hello. The device keeps the private key behind its biometric; we store only the public key.
 *
 * Relying party = the site host from NEXTAUTH_URL (e.g. gramerbazaar.com). Passkeys only work on
 * that exact host over HTTPS (localhost is allowed for development).
 */
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, AuthenticatorTransportFuture, RegistrationResponseJSON } from "@simplewebauthn/types";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSiteUrl } from "@/lib/site-url";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const TRANSPORTS = ["ble", "cable", "hybrid", "internal", "nfc", "smart-card", "usb"] as const satisfies readonly AuthenticatorTransportFuture[];

export class WebAuthnError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function relyingParty() {
  const site = getSiteUrl();
  if (!site) throw new WebAuthnError("Biometric sign-in is unavailable: the site URL (NEXTAUTH_URL) is not configured.", 503);
  const url = new URL(site);
  return { rpID: url.hostname, origin: url.origin, rpName: "GramerBazaar" };
}

const base64url = z.string().min(1).max(20000).regex(/^[A-Za-z0-9_-]+={0,2}$/);

const registrationSchema = z.object({
  id: base64url,
  rawId: base64url,
  type: z.literal("public-key"),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  response: z.object({
    clientDataJSON: base64url,
    attestationObject: base64url,
    authenticatorData: base64url.optional(),
    transports: z.array(z.enum(TRANSPORTS)).optional(),
    publicKeyAlgorithm: z.number().optional(),
    publicKey: base64url.optional()
  })
});

const authenticationSchema = z.object({
  id: base64url,
  rawId: base64url,
  type: z.literal("public-key"),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  response: z.object({
    clientDataJSON: base64url,
    authenticatorData: base64url,
    signature: base64url,
    userHandle: z.string().max(512).optional()
  })
});

export function parseRegistrationResponse(value: unknown): RegistrationResponseJSON {
  const parsed = registrationSchema.safeParse(value);
  if (!parsed.success) throw new WebAuthnError("The biometric response was not valid.");
  return { ...parsed.data, clientExtensionResults: {} };
}

export function parseAuthenticationResponse(value: unknown): AuthenticationResponseJSON {
  const parsed = authenticationSchema.safeParse(value);
  if (!parsed.success) throw new WebAuthnError("The biometric response was not valid.");
  return { ...parsed.data, clientExtensionResults: {} };
}

async function storeChallenge(purpose: "REGISTER" | "LOGIN", challenge: string, userId: string | null) {
  await prisma.webAuthnChallenge.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  const row = await prisma.webAuthnChallenge.create({
    data: { purpose, challenge, userId, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) },
    select: { id: true }
  });
  return row.id;
}

/** Single use: deleted when read. */
async function takeChallenge(challengeId: string, purpose: "REGISTER" | "LOGIN") {
  const row = await prisma.webAuthnChallenge.findUnique({ where: { id: challengeId } });
  if (!row) throw new WebAuthnError("This biometric request expired. Please try again.");
  await prisma.webAuthnChallenge.delete({ where: { id: challengeId } }).catch(() => undefined);
  if (row.purpose !== purpose || row.expiresAt <= new Date()) throw new WebAuthnError("This biometric request expired. Please try again.");
  return row;
}

export async function registrationOptions(user: { id: string; email: string; name: string | null }) {
  const { rpID, rpName } = relyingParty();
  const existing = await prisma.webAuthnCredential.findMany({ where: { userId: user.id }, select: { credentialId: true, transports: true } });
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: user.id,
    userName: user.email,
    userDisplayName: user.name ?? user.email,
    attestationType: "none",
    timeout: 120000,
    excludeCredentials: existing.map((credential) => ({
      id: Buffer.from(credential.credentialId, "base64url"),
      type: "public-key" as const,
      transports: credential.transports.filter((transport): transport is AuthenticatorTransportFuture => (TRANSPORTS as readonly string[]).includes(transport))
    })),
    // Built-in authenticator (Face ID / Touch ID / fingerprint / Windows Hello), discoverable so
    // sign-in needs no email, and the biometric / device PIN is always checked.
    authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "required", userVerification: "required" }
  });
  const challengeId = await storeChallenge("REGISTER", options.challenge, user.id);
  return { options, challengeId };
}

export async function verifyRegistration(userId: string, challengeId: string, response: RegistrationResponseJSON, label: string) {
  const challenge = await takeChallenge(challengeId, "REGISTER");
  if (challenge.userId !== userId) throw new WebAuthnError("This biometric request belongs to another account.", 403);
  const { rpID, origin } = relyingParty();
  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true
  }).catch((error: unknown) => {
    throw new WebAuthnError(error instanceof Error ? error.message : "Biometric registration could not be verified.");
  });
  if (!verification.verified || !verification.registrationInfo) throw new WebAuthnError("Biometric registration could not be verified.");
  const info = verification.registrationInfo;
  const credentialId = Buffer.from(info.credentialID).toString("base64url");
  return prisma.webAuthnCredential.create({
    data: {
      userId,
      credentialId,
      publicKey: Buffer.from(info.credentialPublicKey),
      counter: info.counter,
      transports: response.response.transports ?? [],
      deviceType: info.credentialDeviceType,
      backedUp: info.credentialBackedUp,
      label: label.slice(0, 80)
    },
    select: { id: true, label: true, createdAt: true }
  });
}

export async function authenticationOptions() {
  const { rpID } = relyingParty();
  const options = await generateAuthenticationOptions({ rpID, userVerification: "required", timeout: 120000 });
  const challengeId = await storeChallenge("LOGIN", options.challenge, null);
  return { options, challengeId };
}

/** Verify a sign-in assertion. Returns the user id of the passkey's owner. */
export async function verifyAuthentication(challengeId: string, response: AuthenticationResponseJSON) {
  const challenge = await takeChallenge(challengeId, "LOGIN");
  const credential = await prisma.webAuthnCredential.findUnique({ where: { credentialId: response.id } });
  if (!credential) throw new WebAuthnError("This Face ID / fingerprint sign-in is not registered. Sign in with your password and enable it in Settings → Security.");
  const { rpID, origin } = relyingParty();
  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge.challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    authenticator: {
      credentialID: Buffer.from(credential.credentialId, "base64url"),
      credentialPublicKey: new Uint8Array(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports.filter((transport): transport is AuthenticatorTransportFuture => (TRANSPORTS as readonly string[]).includes(transport))
    }
  }).catch((error: unknown) => {
    throw new WebAuthnError(error instanceof Error ? error.message : "Biometric sign-in could not be verified.");
  });
  if (!verification.verified) throw new WebAuthnError("Biometric sign-in could not be verified.");
  await prisma.webAuthnCredential.update({
    where: { id: credential.id },
    data: { counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() }
  });
  return { userId: credential.userId, credentialLabel: credential.label };
}
