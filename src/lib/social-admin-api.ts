import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { loadMetaConfig, type MetaConfig } from "@/lib/meta-config";
import { isAdminRole } from "@/lib/admin-roles";

// Replaceable in route tests, where there is no request-scoped NextAuth session.
export const socialAdminDeps = { getSession: () => auth() };

export async function requireAdminApi() {
  const session = await socialAdminDeps.getSession();
  if (!session?.user?.id || !isAdminRole(session.user.role)) {
    return { session: null, response: NextResponse.json({ error: "Admin access is required." }, { status: 403 }) };
  }
  return { session, response: null };
}

// Mutations need rate limiting and same-origin checks before the admin check.
export async function guardAdminMutation(request: Request, key: string, limit = 30) {
  const blocked = await protectMutation(request, { key, limit, windowMs: 60 * 60 * 1000 });
  if (blocked) return { session: null, response: blocked };
  return requireAdminApi();
}

export function readMetaConfigOrNull(): MetaConfig | null {
  try {
    return loadMetaConfig();
  } catch {
    return null;
  }
}

export function isAuthorizedCron(request: Request, secret = process.env.CRON_SECRET) {
  const expected = secret ? Buffer.from(`Bearer ${secret}`) : Buffer.alloc(0);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  return expected.length > 0 && expected.length === actual.length && timingSafeEqual(expected, actual);
}
