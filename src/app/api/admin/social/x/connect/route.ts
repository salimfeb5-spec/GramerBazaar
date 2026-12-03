import { NextResponse } from "next/server";
import { getAuthSecret } from "@/lib/auth-secret";
import { isSocialEncryptionConfigured } from "@/lib/social-crypto";
import { requireAdminApi } from "@/lib/social-admin-api";
import { buildXAuthorizationUrl, createXOAuthState, readXConfig, xStateCookie, xStateMaxAgeSeconds } from "@/lib/x-client";

const back = "/admin/marketing/social-auto-post";

/** Starts "Connect X": OAuth 2.0 with PKCE. The signed state (with the PKCE verifier) lives in an httpOnly cookie. */
export async function GET(request: Request) {
  const { session, response } = await requireAdminApi();
  if (response) return response;
  const config = readXConfig();
  const secret = getAuthSecret();
  if (!config || !secret || !isSocialEncryptionConfigured()) return NextResponse.redirect(new URL(`${back}?x=not_configured`, request.url));
  const { state, verifier } = createXOAuthState(session.user.id, secret);
  const redirect = NextResponse.redirect(buildXAuthorizationUrl(config, state, verifier));
  redirect.cookies.set(xStateCookie, state, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/admin/social/x", maxAge: xStateMaxAgeSeconds
  });
  return redirect;
}
