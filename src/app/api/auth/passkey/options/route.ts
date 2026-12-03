import { NextResponse } from "next/server";
import { protectMutation } from "@/lib/api-security";
import { authenticationOptions, WebAuthnError } from "@/lib/webauthn";

/** Challenge for "Sign in with Face ID / Fingerprint" (discoverable passkeys; no email needed). */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "passkey-login-options", limit: 30, windowMs: 10 * 60 * 1000 });
  if (blocked) return blocked;
  try {
    const { options, challengeId } = await authenticationOptions();
    return NextResponse.json({ options, challengeId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof WebAuthnError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Passkey login options failed.", error);
    return NextResponse.json({ error: "Biometric sign-in is unavailable right now. Use your email and password." }, { status: 500 });
  }
}
