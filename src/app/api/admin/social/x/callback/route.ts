import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getAuthSecret } from "@/lib/auth-secret";
import { prisma } from "@/lib/prisma";
import { requireAdminApi } from "@/lib/social-admin-api";
import { connectX } from "@/lib/social-x-connection";
import { createXClient, readXConfig, readXOAuthState, XApiError, xStateCookie } from "@/lib/x-client";

export async function GET(request: Request) {
  const { session, response } = await requireAdminApi();
  if (response) return response;
  const back = (query: string) => {
    const redirect = NextResponse.redirect(new URL(`/admin/marketing/social-auto-post?${query}`, request.url));
    redirect.cookies.delete({ name: xStateCookie, path: "/api/admin/social/x" });
    return redirect;
  };
  const params = new URL(request.url).searchParams;
  if (params.get("error")) return back("x=denied");
  const config = readXConfig();
  const secret = getAuthSecret();
  const code = params.get("code");
  const state = params.get("state");
  const stored = (await cookies()).get(xStateCookie)?.value;
  if (!config || !secret || !code || !state || !stored || state !== stored) return back("x=invalid_state");
  const parsed = readXOAuthState(state, secret);
  if (!parsed || parsed.adminId !== session.user.id) return back("x=invalid_state");
  try {
    const result = await connectX(prisma, createXClient(config), session.user.id, code, parsed.verifier);
    return back(result.missingScopes.length ? "x=missing_scopes" : "x=connected");
  } catch (error) {
    console.error("X connection failed.", error instanceof XApiError ? { status: error.status, message: error.message } : "unexpected error");
    return back("x=connect_failed");
  }
}
