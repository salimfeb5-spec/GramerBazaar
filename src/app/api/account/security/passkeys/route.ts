import { NextResponse } from "next/server";
import { sendSecurityAlert } from "@/lib/notification-recipients";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { parseRegistrationResponse, registrationOptions, verifyRegistration, WebAuthnError } from "@/lib/webauthn";
import { deviceLabel, logSecurityEvent, requestContextFrom } from "@/lib/security-audit";

const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("options") }).strict(),
  z.object({ action: z.literal("verify"), challengeId: z.string().min(10).max(64), response: z.unknown(), label: z.string().trim().max(80).optional() }).strict()
]);
const deleteSchema = z.object({ id: z.string().min(10).max(64) }).strict();

/** Settings → Security → Enable Biometrics (register a passkey on this device). */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "passkey-register", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role === "DISABLED") return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true, email: true, name: true } });
  if (!user?.email) return NextResponse.json({ error: "Your account needs an email address." }, { status: 400 });
  const context = requestContextFrom(request.headers);
  try {
    if (parsed.data.action === "options") {
      const { options, challengeId } = await registrationOptions({ id: user.id, email: user.email, name: user.name });
      return NextResponse.json({ options, challengeId });
    }
    const label = parsed.data.label || deviceLabel(context.userAgent);
    const credential = await verifyRegistration(user.id, parsed.data.challengeId, parseRegistrationResponse(parsed.data.response), label);
    await logSecurityEvent("BIOMETRIC_ENROLLED", { userId: user.id, context, detail: credential.label });
    sendSecurityAlert(user.id, "Face ID / fingerprint sign-in enabled", `Face ID / fingerprint sign-in was enabled for your GramerBazaar account on ${credential.label ?? "a device"}.`);
    return NextResponse.json({ enabled: true, credential });
  } catch (error) {
    const message = error instanceof WebAuthnError ? error.message : "Biometric setup failed.";
    await logSecurityEvent("BIOMETRIC_ENROLL_FAILED", { userId: user.id, context, detail: message });
    if (error instanceof WebAuthnError) return NextResponse.json({ error: message }, { status: error.status });
    console.error("Passkey registration failed.", error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** Remove a biometric sign-in. */
export async function DELETE(request: Request) {
  const blocked = await protectMutation(request, { key: "passkey-remove", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role === "DISABLED") return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const parsed = deleteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const removed = await prisma.webAuthnCredential.deleteMany({ where: { id: parsed.data.id, userId: session.user.id } });
  if (!removed.count) return NextResponse.json({ error: "Not found." }, { status: 404 });
  await logSecurityEvent("BIOMETRIC_REMOVED", { userId: session.user.id, context: requestContextFrom(request.headers), detail: parsed.data.id });
  return NextResponse.json({ removed: true });
}
