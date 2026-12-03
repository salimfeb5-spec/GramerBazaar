/**
 * CJ authentication.
 *   POST /authentication/getAccessToken      { apiKey }        → openId, accessToken(+expiry), refreshToken(+expiry)
 *   POST /authentication/refreshAccessToken  { refreshToken }  → accessToken(+expiry), refreshToken(+expiry)
 *   POST /authentication/logout              (CJ-Access-Token) → invalidates both tokens
 * Tokens currently live 180 days. We refresh REFRESH_WINDOW_DAYS before expiry, or immediately when CJ
 * rejects a token. When the refresh token is gone or expired, we re-authenticate with the stored API key.
 */
import { CjApiError, cjRequest, type CjRequestOptions } from "@/lib/cj/client";
import { decryptCjSecret, encryptCjSecret, maskedLast4 } from "@/lib/cj/crypto";

export const REFRESH_WINDOW_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Used only when CJ returns an unreadable expiry date: assume a short life so we refresh early. */
const FALLBACK_TOKEN_LIFETIME_MS = 15 * DAY_MS;

export type CjTokenSet = {
  accessToken: string;
  accessTokenExpiresAt: Date;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
  openId: string | null;
};

/** What we persist (encrypted values only). */
export type CjStoredConnection = {
  apiKeyEnc: string | null;
  accessTokenEnc: string | null;
  refreshTokenEnc: string | null;
  accessTokenExpiresAt: Date | null;
  refreshTokenExpiresAt: Date | null;
  openIdEnc: string | null;
  status: string;
};

export type CjConnectionStore = {
  load(): Promise<CjStoredConnection | null>;
  save(update: Partial<CjStoredConnection> & { apiKeyLast4?: string | null; lastError?: string | null; lastCheckedAt?: Date; connectedAt?: Date | null; enabled?: boolean }): Promise<void>;
};

export type CjAuthDeps = {
  store: CjConnectionStore;
  request?: typeof cjRequest;
  requestOptions?: Pick<CjRequestOptions, "fetchImpl" | "sleep" | "baseUrl" | "unthrottled">;
  now?: () => Date;
};

export class CjNotConnectedError extends Error {
  constructor(message = "CJ is not connected. Add your CJ API key in Admin → CJ Dropshipping → Settings.") {
    super(message);
    this.name = "CjNotConnectedError";
  }
}

type RawTokenData = {
  openId?: number | string | null;
  accessToken?: string;
  accessTokenExpiryDate?: string;
  refreshToken?: string;
  refreshTokenExpiryDate?: string;
};

function parseDate(value: string | undefined, now: Date) {
  const parsed = value ? new Date(value) : new Date(Number.NaN);
  return Number.isNaN(parsed.getTime()) || parsed.getTime() <= now.getTime() ? new Date(now.getTime() + FALLBACK_TOKEN_LIFETIME_MS) : parsed;
}

export function parseTokenResponse(data: RawTokenData | null | undefined, now: Date, previousOpenId: string | null = null): CjTokenSet {
  if (!data?.accessToken || !data.refreshToken) throw new CjApiError("CJ did not return an access token.", null, null, null, "/authentication");
  return {
    accessToken: data.accessToken,
    accessTokenExpiresAt: parseDate(data.accessTokenExpiryDate, now),
    refreshToken: data.refreshToken,
    refreshTokenExpiresAt: parseDate(data.refreshTokenExpiryDate, now),
    // Refresh responses do not include openId: keep the one from the original sign-in.
    openId: data.openId === undefined || data.openId === null || data.openId === "" ? previousOpenId : String(data.openId)
  };
}

export type TokenHealth = "MISSING" | "VALID" | "REFRESH_DUE" | "EXPIRED";

export function accessTokenHealth(expiresAt: Date | null, now: Date): TokenHealth {
  if (!expiresAt) return "MISSING";
  const remaining = expiresAt.getTime() - now.getTime();
  if (remaining <= 0) return "EXPIRED";
  return remaining <= REFRESH_WINDOW_DAYS * DAY_MS ? "REFRESH_DUE" : "VALID";
}

function encryptedTokens(tokens: CjTokenSet) {
  return {
    accessTokenEnc: encryptCjSecret(tokens.accessToken, "accessToken"),
    refreshTokenEnc: encryptCjSecret(tokens.refreshToken, "refreshToken"),
    accessTokenExpiresAt: tokens.accessTokenExpiresAt,
    refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
    openIdEnc: tokens.openId ? encryptCjSecret(tokens.openId, "openId") : null
  };
}

function decryptOrNull(value: string | null, field: "apiKey" | "accessToken" | "refreshToken" | "openId") {
  if (!value) return null;
  try {
    return decryptCjSecret(value, field);
  } catch {
    return null;
  }
}

export function createCjAuth(deps: CjAuthDeps) {
  const request = deps.request ?? cjRequest;
  const now = deps.now ?? (() => new Date());
  const opts = deps.requestOptions ?? {};

  async function fetchTokensWithApiKey(apiKey: string, previousOpenId: string | null) {
    const data = await request<RawTokenData>("/authentication/getAccessToken", { ...opts, method: "POST", body: { apiKey } });
    return parseTokenResponse(data, now(), previousOpenId);
  }

  async function fetchTokensWithRefresh(refreshToken: string, previousOpenId: string | null) {
    const data = await request<RawTokenData>("/authentication/refreshAccessToken", { ...opts, method: "POST", body: { refreshToken } });
    return parseTokenResponse(data, now(), previousOpenId);
  }

  /** Saves a new API key and signs in with it. The key is validated by CJ before anything is stored. */
  async function connect(apiKey: string) {
    const trimmed = apiKey.trim();
    if (trimmed.length < 10 || trimmed.length > 200) throw new CjApiError("Enter the CJ API key exactly as shown in your CJ account (API tab).", null, null, null, "/authentication/getAccessToken");
    const tokens = await fetchTokensWithApiKey(trimmed, null);
    await deps.store.save({
      apiKeyEnc: encryptCjSecret(trimmed, "apiKey"),
      apiKeyLast4: maskedLast4(trimmed),
      ...encryptedTokens(tokens),
      status: "CONNECTED",
      lastError: null,
      lastCheckedAt: now(),
      connectedAt: now()
    });
    return { accessTokenExpiresAt: tokens.accessTokenExpiresAt, refreshTokenExpiresAt: tokens.refreshTokenExpiresAt };
  }

  /** Refreshes the token set: refresh token first, then the stored API key as a fallback. */
  async function refresh(stored: CjStoredConnection, reason: string) {
    const openId = decryptOrNull(stored.openIdEnc, "openId");
    const refreshToken = decryptOrNull(stored.refreshTokenEnc, "refreshToken");
    const refreshUsable = refreshToken && stored.refreshTokenExpiresAt && stored.refreshTokenExpiresAt.getTime() > now().getTime();
    let tokens: CjTokenSet | null = null;
    let method: "refreshToken" | "apiKey" = "refreshToken";
    if (refreshUsable) {
      try {
        tokens = await fetchTokensWithRefresh(refreshToken, openId);
      } catch (error) {
        if (!(error instanceof CjApiError) || !error.isAuthError) throw error;
      }
    }
    if (!tokens) {
      const apiKey = decryptOrNull(stored.apiKeyEnc, "apiKey");
      if (!apiKey) {
        await deps.store.save({ status: "ERROR", lastError: "CJ session expired and no API key is stored. Reconnect in CJ settings.", lastCheckedAt: now() });
        throw new CjNotConnectedError("CJ session expired. Reconnect with your API key in CJ settings.");
      }
      method = "apiKey";
      tokens = await fetchTokensWithApiKey(apiKey, openId);
    }
    await deps.store.save({ ...encryptedTokens(tokens), status: "CONNECTED", lastError: null, lastCheckedAt: now() });
    return { accessToken: tokens.accessToken, method, reason };
  }

  /** Returns a usable access token, refreshing automatically when it is expired or close to expiry. */
  async function getAccessToken(options: { forceRefresh?: boolean } = {}) {
    const stored = await deps.store.load();
    if (!stored || (!stored.accessTokenEnc && !stored.apiKeyEnc)) throw new CjNotConnectedError();
    const health = accessTokenHealth(stored.accessTokenExpiresAt, now());
    const current = decryptOrNull(stored.accessTokenEnc, "accessToken");
    if (!options.forceRefresh && current && health === "VALID") return { accessToken: current, refreshed: false as const };
    const result = await refresh(stored, options.forceRefresh ? "rejected-by-cj" : health === "MISSING" ? "missing" : health.toLowerCase());
    return { accessToken: result.accessToken, refreshed: true as const, method: result.method, reason: result.reason };
  }

  /** Authenticated call with one automatic retry after a token refresh when CJ rejects the token. */
  async function call<T>(path: string, options: Omit<CjRequestOptions, "accessToken"> = {}) {
    const first = await getAccessToken();
    try {
      return await request<T>(path, { ...opts, ...options, accessToken: first.accessToken });
    } catch (error) {
      if (!(error instanceof CjApiError) || !error.isAuthError) throw error;
      const retried = await getAccessToken({ forceRefresh: true });
      return request<T>(path, { ...opts, ...options, accessToken: retried.accessToken });
    }
  }

  /** Logs out at CJ (best effort) and wipes every stored credential. Also switches the module off. */
  async function disconnect() {
    const stored = await deps.store.load();
    const token = decryptOrNull(stored?.accessTokenEnc ?? null, "accessToken");
    let loggedOut = false;
    if (token) {
      try {
        await request<boolean>("/authentication/logout", { ...opts, method: "POST", accessToken: token, body: {} });
        loggedOut = true;
      } catch {
        loggedOut = false;
      }
    }
    await deps.store.save({
      apiKeyEnc: null, apiKeyLast4: null, accessTokenEnc: null, refreshTokenEnc: null,
      accessTokenExpiresAt: null, refreshTokenExpiresAt: null, openIdEnc: null,
      status: "DISCONNECTED", lastError: null, lastCheckedAt: now(), connectedAt: null, enabled: false
    });
    return { loggedOut };
  }

  return { connect, getAccessToken, call, disconnect };
}
