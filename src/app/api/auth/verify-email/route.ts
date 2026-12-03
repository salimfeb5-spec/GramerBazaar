import { NextResponse } from "next/server";
import { protectMutation } from "@/lib/api-security";
import { verifyEmailToken } from "@/lib/account-tokens";

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "verify-email", limit: 10, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  const body: unknown = await request.json().catch(() => null);
  const token = typeof body === "object" && body !== null && "token" in body && typeof body.token === "string" ? body.token : "";

  try {
    const verified = await verifyEmailToken(token);
    if (!verified) return NextResponse.json({ error: "That verification link is invalid or has expired." }, { status: 400 });
    return NextResponse.json({ verified: true });
  } catch (error) {
    console.error("Email verification failed.", error);
    return NextResponse.json({ error: "We could not verify your email. Please try again." }, { status: 500 });
  }
}
