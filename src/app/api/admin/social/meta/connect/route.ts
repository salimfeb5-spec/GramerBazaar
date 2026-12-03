import { NextResponse } from "next/server";
import { getAuthSecret } from "@/lib/auth-secret";
import { createMetaClient } from "@/lib/meta-client";
import { createMetaState, metaStateCookie, metaStateMaxAgeSeconds } from "@/lib/meta-oauth-state";
import { isSocialEncryptionConfigured } from "@/lib/social-crypto";
import { readMetaConfigOrNull, requireAdminApi } from "@/lib/social-admin-api";

export async function GET(request: Request) {
  const { session, response } = await requireAdminApi();
  if (response) return response;
  const config = readMetaConfigOrNull();
  const secret = getAuthSecret();
  if (!config || !secret || !isSocialEncryptionConfigured()) return NextResponse.redirect(new URL("/admin/social?error=not_configured", request.url));
  const state = createMetaState(session.user.id, secret);
  const redirect = NextResponse.redirect(createMetaClient(config).buildAuthorizationUrl(state));
  redirect.cookies.set(metaStateCookie, state, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/admin/social/meta", maxAge: metaStateMaxAgeSeconds
  });
  return redirect;
}
