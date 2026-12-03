import { handlers } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import type { NextRequest } from "next/server";

export const GET = handlers.GET;

export async function POST(request: NextRequest) {
  const path = new URL(request.url).pathname;
  if (path.endsWith("/callback/credentials") || path.endsWith("/callback/email-verification")) {
    const blocked = await protectMutation(request, {
      key: path.endsWith("/callback/credentials") ? "credentials-login" : "verify-email",
      limit: 10,
      windowMs: 15 * 60 * 1000
    });
    if (blocked) return blocked;
  }
  return handlers.POST(request);
}
