import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isAdminRole } from "@/lib/admin-roles";

/** DropBazar admin API guard: CSRF/origin + rate limit (mutations) and admin role (Master Admin or Sub-Admin). */
export async function guardDropbazarAdmin(request: Request, key: string, options: { mutation?: boolean; limit?: number } = {}) {
  if (options.mutation !== false) {
    const blocked = await protectMutation(request, { key: `dropbazar-${key}`, limit: options.limit ?? 120, windowMs: 60 * 60 * 1000 });
    if (blocked) return { response: blocked } as const;
  }
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return { response: NextResponse.json({ error: "Admin access is required." }, { status: 403 }) } as const;
  return { session } as const;
}
