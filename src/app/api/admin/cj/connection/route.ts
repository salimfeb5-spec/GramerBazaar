import { NextResponse } from "next/server";
import { z } from "zod";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { isCjEncryptionConfigured } from "@/lib/cj/crypto";
import { cjLog } from "@/lib/cj/log";
import { cjAuth, describeCjError } from "@/lib/cj/service";

const connectSchema = z.object({ apiKey: z.string().trim().min(10, "Enter your CJ API key.").max(200) }).strict();

/** Save the CJ API key and sign in with it (key is validated by CJ before it is stored). */
export async function POST(request: Request) {
  const guard = await guardCjAdmin(request, "connect", { limit: 10 });
  if ("response" in guard) return guard.response;
  if (!isCjEncryptionConfigured()) {
    return NextResponse.json({ error: "CJ_TOKEN_ENCRYPTION_KEY is not configured on the server, so credentials cannot be stored securely. Add it in Vercel → Environment Variables and redeploy." }, { status: 503 });
  }
  const parsed = connectSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Enter your CJ API key." }, { status: 400 });
  try {
    const result = await cjAuth.connect(parsed.data.apiKey);
    await cjLog("AUTH", "INFO", "Connected to CJ with a new API key.", { actorId: guard.session.user.id, detail: { accessTokenExpiresAt: result.accessTokenExpiresAt.toISOString(), refreshTokenExpiresAt: result.refreshTokenExpiresAt.toISOString() } });
    return NextResponse.json({ connected: true, accessTokenExpiresAt: result.accessTokenExpiresAt, refreshTokenExpiresAt: result.refreshTokenExpiresAt });
  } catch (error) {
    const message = describeCjError(error);
    await cjLog("AUTH", "ERROR", `Connect failed: ${message}`, { actorId: guard.session.user.id });
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

/** Disconnect: logs out at CJ, deletes the stored key and tokens, and switches the module off. */
export async function DELETE(request: Request) {
  const guard = await guardCjAdmin(request, "disconnect", { limit: 10 });
  if ("response" in guard) return guard.response;
  try {
    const { loggedOut } = await cjAuth.disconnect();
    await cjLog("AUTH", "WARN", `Disconnected from CJ${loggedOut ? "" : " (CJ logout call failed; local credentials were deleted anyway)"}. Module switched off.`, { actorId: guard.session.user.id });
    return NextResponse.json({ disconnected: true, loggedOut });
  } catch (error) {
    console.error("[cj] Disconnect failed.", error instanceof Error ? error.message : "unexpected error");
    return NextResponse.json({ error: "We could not disconnect CJ." }, { status: 500 });
  }
}
