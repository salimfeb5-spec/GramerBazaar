import { NextResponse } from "next/server";
import { isEmailDeliveryConfigured, sendSecurityCodeEmail } from "@/lib/account-email";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { issueJoinCode } from "@/lib/vendor-join";

/** /vendor/join step 1 for new accounts: email a 6-digit code that proves the vendor owns the address. */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "vendor-join-code", limit: 6, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  if (!isEmailDeliveryConfigured()) return NextResponse.json({ error: "Email delivery is not available right now. Please try again later or contact support." }, { status: 503 });
  const body: unknown = await request.json().catch(() => null);
  const email = typeof body === "object" && body !== null && "email" in body && typeof body.email === "string" ? body.email : "";
  const result = await issueJoinCode(prisma, email);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  try {
    await sendSecurityCodeEmail(result.email, result.code, "finish opening your GramerBazaar shop", result.minutes);
  } catch (error) {
    console.error("Vendor join code email failed.", error instanceof Error ? error.message : "unexpected error");
    return NextResponse.json({ error: "We could not send the code. Check the email address and try again." }, { status: 502 });
  }
  return NextResponse.json({ sent: true, email: result.email });
}
