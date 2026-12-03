import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getAuthSecret } from "@/lib/auth-secret";
import { createMetaClient, MetaApiError } from "@/lib/meta-client";
import { metaStateCookie, readMetaState } from "@/lib/meta-oauth-state";
import { prisma } from "@/lib/prisma";
import { readMetaConfigOrNull, requireAdminApi } from "@/lib/social-admin-api";
import { connectMeta } from "@/lib/social-connection";

export async function GET(request: Request) {
  const { session, response } = await requireAdminApi();
  if (response) return response;
  const back = (reason: string) => {
    const redirect = NextResponse.redirect(new URL(`/admin/social?${reason}`, request.url));
    redirect.cookies.delete({ name: metaStateCookie, path: "/api/admin/social/meta" });
    return redirect;
  };
  const params = new URL(request.url).searchParams;
  if (params.get("error")) return back("error=denied");
  const config = readMetaConfigOrNull();
  const secret = getAuthSecret();
  const code = params.get("code");
  const state = params.get("state");
  const stored = (await cookies()).get(metaStateCookie)?.value;
  if (!config || !secret || !code || !state || !stored || state !== stored) return back("error=invalid_state");
  const parsed = readMetaState(state, secret);
  if (!parsed || parsed.adminId !== session.user.id) return back("error=invalid_state");
  try {
    await connectMeta(prisma, createMetaClient(config), session.user.id, code);
    return back("connected=1");
  } catch (error) {
    console.error("Meta connection failed.", error instanceof MetaApiError ? { status: error.status, code: error.code } : "unexpected error");
    return back("error=connect_failed");
  }
}
