import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { revokeOtherSessions, revokeUserSession } from "@/lib/user-sessions";

const schema = z.union([z.object({ id: z.string().min(10).max(64) }).strict(), z.object({ others: z.literal(true) }).strict()]);

/** Sign out a remembered device, or every device except this one. */
export async function DELETE(request: Request) {
  const blocked = await protectMutation(request, { key: "session-revoke", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role === "DISABLED") return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  if ("others" in parsed.data) {
    const count = await revokeOtherSessions(session.user.id, session.sessionId ?? null);
    return NextResponse.json({ revoked: count });
  }
  const revoked = await revokeUserSession(session.user.id, parsed.data.id, parsed.data.id === session.sessionId ? "Signed out this device" : "Removed remembered device");
  return NextResponse.json({ revoked: revoked ? 1 : 0, currentDevice: parsed.data.id === session.sessionId });
}
