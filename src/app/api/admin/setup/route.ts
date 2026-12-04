import { NextResponse } from "next/server";
import { protectMutation } from "@/lib/api-security";
import { ADMIN_PASSWORD_RULE, createFirstAdmin, firstAdminSchema, hasMasterAdmin, setupTokenMatches } from "@/lib/admin-bootstrap";
import { logSecurityEvent, requestContextFrom } from "@/lib/security-audit";

// First Master Admin setup. Locked once an active Master Admin exists, and always requires ADMIN_SETUP_TOKEN.
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-setup", limit: 5, windowMs: 15 * 60 * 1000 });
  if (blocked) return blocked;
  try {
    if (await hasMasterAdmin()) return NextResponse.json({ error: "Setup is already complete. Sign in at /admin/login." }, { status: 409 });
    const parsed = firstAdminSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      const error = field === "password" ? ADMIN_PASSWORD_RULE : field === "email" ? "Enter a valid email address." : field === "name" ? "Name must be 2–80 characters." : "Enter the setup token.";
      return NextResponse.json({ error, field }, { status: 400 });
    }
    const { token, ...input } = parsed.data;
    if (!setupTokenMatches(token)) {
      await logSecurityEvent("LOGIN_FAILED", { context: requestContextFrom(request.headers), detail: "Admin setup: wrong setup token" }).catch(() => undefined);
      return NextResponse.json({ error: "The setup token is not correct.", field: "token" }, { status: 403 });
    }
    const result = await createFirstAdmin(input);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ created: true }, { status: 201 });
  } catch (error) {
    console.error("First admin setup failed.", error);
    return NextResponse.json({ error: "We could not create the Master Admin. Please try again." }, { status: 500 });
  }
}
