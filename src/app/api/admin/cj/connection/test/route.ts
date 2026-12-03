import { NextResponse } from "next/server";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { testCjConnection } from "@/lib/cj/service";

/** Test Connection button: valid token (auto-refresh) + one read-only CJ call. */
export async function POST(request: Request) {
  const guard = await guardCjAdmin(request, "test", { limit: 30 });
  if ("response" in guard) return guard.response;
  const result = await testCjConnection(guard.session.user.id);
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
