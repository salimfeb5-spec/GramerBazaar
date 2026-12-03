import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { revokeTrustedDevice } from "@/lib/payout-access";

const schema = z.object({ id: z.string().min(10).max(64) }).strict();

/** Remove a device trusted for the payout area (it will need an email code again). */
export async function DELETE(request: Request) {
  const blocked = await protectMutation(request, { key: "trusted-device-revoke", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role === "DISABLED") return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const revoked = await revokeTrustedDevice(session.user.id, parsed.data.id);
  return revoked ? NextResponse.json({ revoked: true }) : NextResponse.json({ error: "Not found." }, { status: 404 });
}
