import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { siteUrl } from "@/lib/seo";

/**
 * X (Twitter) API v2 client for the platform's own X account: OAuth 2.0 Authorization Code with PKCE
 * (confidential client), POST /2/media/upload for the product image and POST /2/tweets for the post.
 *
 * Env: X_CLIENT_ID, X_CLIENT_SECRET (X Developer Portal → your app → Keys and tokens → OAuth 2.0).
 * The app needs "Read and write" permissions and this callback URL: <site>/api/admin/social/x/callback
 * Access tokens last 2 hours; refresh tokens rotate on every refresh, so the new one is always stored.
 */

export const xScopes = ["tweet.read", "tweet.write", "users.read", "media.write", "offline.access"] as const;
const apiBase = "https://api.x.com";
const authorizeUrl = "https://x.com/i/oauth2/authorize";

export type XConfig = { clientId: string; clientSecret: string; redirectUri: string };

export function readXConfig(env: Record<string, string | undefined> = process.env): XConfig | null {
  const clientId = env.X_CLIENT_ID?.trim();
  const clientSecret = env.X_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, redirectUri: `${siteUrl()}/api/admin/social/x/callback` };
}

export function xSetupStatus(env: Record<string, string | undefined> = process.env) {
  return { clientId: Boolean(env.X_CLIENT_ID?.trim()), clientSecret: Boolean(env.X_CLIENT_SECRET?.trim()), redirectUri: `${siteUrl()}/api/admin/social/x/callback` };
}

/** Error from the X API. `ambiguous` = the request may have created the post (timeout / 5xx on create). */
export class XApiError extends Error {
  constructor(message: string, readonly status: number, readonly options: { ambiguous?: boolean; reconnect?: boolean; rateLimited?: boolean } = {}) {
    super(message);
    this.name = "XApiError";
  }
}

// ---- OAuth state (signed, bound to the admin) + PKCE ----------------------------------------------

export const xStateCookie = "x_oauth_state";
export const xStateMaxAgeSeconds = 10 * 60;

export function createXOAuthState(adminId: string, secret: string, now = Date.now()) {
  const verifier = randomBytes(48).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ a: adminId, v: verifier, n: randomBytes(12).toString("base64url"), t: now })).toString("base64url");
  const signature = createHmac("sha256", secret).update(`x-oauth:${payload}`).digest("base64url");
  return { state: `${payload}.${signature}`, verifier };
}

export function readXOAuthState(state: string, secret: string, now = Date.now()): { adminId: string; verifier: string } | null {
  const [payload, signature] = state.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(createHmac("sha256", secret).update(`x-oauth:${payload}`).digest("base64url"));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const value = parsed as Record<string, unknown>;
    if (typeof value.a !== "string" || typeof value.v !== "string" || typeof value.t !== "number") return null;
    if (now - value.t > xStateMaxAgeSeconds * 1000 || value.t > now + 60_000) return null;
    return { adminId: value.a, verifier: value.v };
  } catch {
    return null;
  }
}

export const pkceChallenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export function buildXAuthorizationUrl(config: XConfig, state: string, verifier: string) {
  const url = new URL(authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", xScopes.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", pkceChallenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

// ---- HTTP ------------------------------------------------------------------------------------------

export type XTokens = { accessToken: string; refreshToken: string | null; expiresAt: Date; scopes: string[] };
export type XUser = { id: string; username: string; name: string };

type Fetch = typeof fetch;

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function errorMessage(body: Record<string, unknown>, status: number) {
  const detail = typeof body.detail === "string" ? body.detail
    : typeof body.error_description === "string" ? body.error_description
      : Array.isArray(body.errors) && typeof (body.errors[0] as { message?: unknown } | undefined)?.message === "string" ? String((body.errors[0] as { message: string }).message)
        : typeof body.title === "string" ? body.title
          : typeof body.error === "string" ? body.error : `HTTP ${status}`;
  return detail.slice(0, 300);
}

function toError(status: number, body: Record<string, unknown>, ambiguousOnServerError: boolean) {
  const message = errorMessage(body, status);
  if (status === 401) return new XApiError(`X rejected the access token. Reconnect X. (${message})`, status, { reconnect: true });
  if (status === 403 && /oauth|token|scope|permission/i.test(message)) return new XApiError(`X refused access. Reconnect X with write permission. (${message})`, status, { reconnect: true });
  if (status === 429) return new XApiError(`X rate limit reached. (${message})`, status, { rateLimited: true });
  if (status >= 500) return new XApiError(`X server error. (${message})`, status, { ambiguous: ambiguousOnServerError });
  return new XApiError(message, status);
}

export type XClient = {
  exchangeCode(code: string, verifier: string): Promise<XTokens>;
  refresh(refreshToken: string): Promise<XTokens>;
  me(accessToken: string): Promise<XUser>;
  uploadImage(accessToken: string, image: Buffer): Promise<string>;
  createPost(accessToken: string, text: string, mediaIds: string[]): Promise<{ id: string }>;
  revoke(token: string): Promise<boolean>;
};

export function createXClient(config: XConfig, fetcher: Fetch = fetch): XClient {
  const basic = `Basic ${Buffer.from(`${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`).toString("base64")}`;

  async function tokenRequest(form: Record<string, string>): Promise<XTokens> {
    let response: Response;
    try {
      response = await fetcher(`${apiBase}/2/oauth2/token`, {
        method: "POST",
        headers: { Authorization: basic, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form).toString(),
        signal: AbortSignal.timeout(15_000)
      });
    } catch {
      throw new XApiError("X could not be reached.", 0);
    }
    const body = await readJson(response);
    if (!response.ok || typeof body.access_token !== "string") {
      const error = toError(response.status, body, false);
      // invalid_grant = revoked or already-used refresh token: the account must be reconnected.
      if (response.status === 400 && body.error === "invalid_grant") throw new XApiError(`X sign-in expired. Reconnect X. (${errorMessage(body, 400)})`, 400, { reconnect: true });
      throw error;
    }
    const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 7200;
    return {
      accessToken: body.access_token,
      refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : null,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      scopes: typeof body.scope === "string" ? body.scope.split(" ").filter(Boolean) : []
    };
  }

  async function api(path: string, accessToken: string, init: RequestInit & { ambiguousOnServerError?: boolean } = {}) {
    let response: Response;
    try {
      response = await fetcher(`${apiBase}${path}`, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new XApiError("X did not respond.", 0, { ambiguous: init.ambiguousOnServerError === true });
    }
    const body = await readJson(response);
    if (!response.ok) throw toError(response.status, body, init.ambiguousOnServerError === true);
    return body;
  }

  return {
    exchangeCode: (code, verifier) => tokenRequest({ grant_type: "authorization_code", code, redirect_uri: config.redirectUri, code_verifier: verifier, client_id: config.clientId }),
    refresh: (refreshToken) => tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: config.clientId }),
    async me(accessToken) {
      const body = await api("/2/users/me", accessToken);
      const data = (body.data ?? {}) as Record<string, unknown>;
      if (typeof data.id !== "string" || typeof data.username !== "string") throw new XApiError("X did not return the account details.", 502);
      return { id: data.id, username: data.username, name: typeof data.name === "string" ? data.name : data.username };
    },
    async uploadImage(accessToken, image) {
      const body = await api("/2/media/upload", accessToken, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ media: image.toString("base64"), media_category: "tweet_image" })
      });
      const data = (body.data ?? {}) as Record<string, unknown>;
      if (typeof data.id !== "string") throw new XApiError("X did not return a media id for the image.", 502);
      return data.id;
    },
    async createPost(accessToken, text, mediaIds) {
      const body = await api("/2/tweets", accessToken, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mediaIds.length ? { text, media: { media_ids: mediaIds } } : { text }),
        ambiguousOnServerError: true
      });
      const data = (body.data ?? {}) as Record<string, unknown>;
      if (typeof data.id !== "string") throw new XApiError("X did not confirm the post.", 502, { ambiguous: true });
      return { id: data.id };
    },
    async revoke(token) {
      try {
        const response = await fetcher(`${apiBase}/2/oauth2/revoke`, {
          method: "POST",
          headers: { Authorization: basic, "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token, token_type_hint: "refresh_token", client_id: config.clientId }).toString(),
          signal: AbortSignal.timeout(10_000)
        });
        return response.ok;
      } catch {
        return false;
      }
    }
  };
}

/** X counts every link as 23 characters (t.co); everything else by code point. Used to fit the 280 limit. */
export function xWeightedLength(text: string) {
  const urls = text.match(/https?:\/\/\S+/g) ?? [];
  let rest = text;
  for (const url of urls) rest = rest.replace(url, "");
  return [...rest].length + urls.length * 23;
}

export const xPermalink = (username: string | null, postId: string) => `https://x.com/${username ?? "i/web"}/status/${postId}`;
