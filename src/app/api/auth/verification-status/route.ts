import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { rateLimitRequest } from "@/lib/api-security";
import { readVerificationWaitProof, verificationWaitCookie } from "@/lib/verification-wait";

export async function GET(request: NextRequest) {
  try {
    const userId = readVerificationWaitProof(request.cookies.get(verificationWaitCookie)?.value);
    if (!userId) return NextResponse.json({ error: "Verification status is unavailable. Request another email below." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    const blocked = await rateLimitRequest(request, { key: "verification-status", limit: 300, windowMs: 15 * 60 * 1000 });
    if (blocked) return blocked;
    const account = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, emailVerified: true, isActive: true } });
    if (!account?.email || !account.isActive) {
      return NextResponse.json({ error: "Verification status is unavailable. Request another email below." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ email: account.email, verified: Boolean(account.emailVerified) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Could not check verification status.", error);
    return NextResponse.json({ error: "Could not check verification status. Please try again." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
