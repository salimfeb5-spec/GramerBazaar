/** Guard for payment administration APIs: same-site + rate-limited mutations, admin session, Master Admin where required. */
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isAdminRole, isOwnerRole } from "@/lib/admin-roles";

export async function guardPaymentAdmin(request: Request, key: string, options: { masterOnly: boolean; mutation?: boolean }) {
  if (options.mutation !== false) {
    const blocked = await protectMutation(request, { key: `payment-admin-${key}`, limit: 120, windowMs: 60 * 60 * 1000 });
    if (blocked) return { response: blocked } as const;
  }
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return { response: NextResponse.json({ error: "Admin access is required." }, { status: 403 }) } as const;
  if (options.masterOnly && !isOwnerRole(session.user.role)) return { response: NextResponse.json({ error: "Only the Master Admin can do this." }, { status: 403 }) } as const;
  return { actor: { id: session.user.id, name: session.user.name ?? session.user.email ?? "Admin" } } as const;
}
