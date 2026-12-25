/**
 * Dropshipping.com.bd (Mohasagor Group) reseller API client — server only.
 *
 * Official documentation: Dropshipper panel → Setting → API ("Mohasagor dropshipper API documentation").
 *   Base URL:  https://mohasagor.com   (moved from mohasagor.com.bd on 17 Nov 2026)
 *   Headers:   api-key (every call), secret-key (every call except POST /api/reseller/order/store),
 *              Accept: application/json, Content-Type: application/json for POST.
 *   Limit:     5 requests per minute across product, availability, cities and status (HTTP 429 above).
 *   Envelope:  { "status": true | false | 200, ..., "message": "..." }
 *
 * Credentials come only from DROPSHIPPING_BD_API_KEY, DROPSHIPPING_BD_SECRET_KEY and
 * DROPSHIPPING_BD_RESELLER_ID. They are never returned to the browser, put in URLs or written to logs.
 */
export const DSBD_DEFAULT_BASE = "https://mohasagor.com";

export type DsbdEnv = Record<string, string | undefined>;

export function dsbdCredentials(env: DsbdEnv = process.env) {
  const apiKey = env.DROPSHIPPING_BD_API_KEY?.trim() ?? "";
  const secretKey = env.DROPSHIPPING_BD_SECRET_KEY?.trim() ?? "";
  const resellerId = Number(env.DROPSHIPPING_BD_RESELLER_ID?.trim());
  return { apiKey, secretKey, resellerId: Number.isInteger(resellerId) && resellerId > 0 ? resellerId : null };
}

/** Which of the three credentials are set (for the admin status card; never the values). */
export function dsbdCredentialStatus(env: DsbdEnv = process.env) {
  const credentials = dsbdCredentials(env);
  return { apiKey: Boolean(credentials.apiKey), secretKey: Boolean(credentials.secretKey), resellerId: credentials.resellerId !== null };
}

export function dsbdConfigured(env: DsbdEnv = process.env) {
  const status = dsbdCredentialStatus(env);
  return status.apiKey && status.secretKey && status.resellerId;
}

export function dsbdDisabledByEnv(env: DsbdEnv = process.env) {
  return env.DROPSHIPPING_BD_INTEGRATION_ENABLED?.trim().toLowerCase() === "false";
}

export class DsbdApiError extends Error {
  constructor(message: string, readonly status: number, readonly kind: "auth" | "forbidden" | "validation" | "rate_limit" | "server" | "network" | "refused" | "config", readonly body: unknown = null) {
    super(message);
    this.name = "DsbdApiError";
  }
  /** True when the supplier may already have acted (network drop or server error after sending). */
  get outcomeUnknown() {
    return this.kind === "network" || this.kind === "server";
  }
}

/** Never let a credential reach an error message, a log line or the browser. */
export function redactSecrets(text: string, env: DsbdEnv = process.env) {
  let out = text;
  const { apiKey, secretKey } = dsbdCredentials(env);
  for (const secret of [apiKey, secretKey]) if (secret && secret.length >= 6) out = out.split(secret).join("[redacted]");
  return out;
}

export function dsbdErrorMessage(body: unknown, status: number) {
  const message = body && typeof body === "object" && typeof (body as Record<string, unknown>).message === "string" ? String((body as Record<string, unknown>).message).trim() : "";
  if (status === 401) return message && !/^invalid\b/i.test(message) ? `The supplier rejected the credentials: ${message}` : "The supplier rejected the API key or secret key (missing or invalid). Copy them again from Dropshipping.com.bd → Setting → API.";
  if (status === 403) return message ? `The supplier refused the request: ${message}` : "The reseller ID does not match the API key.";
  if (status === 422) return message || "The supplier needs a required query parameter.";
  if (status === 429) return "The supplier's limit of 5 requests per minute was reached. Wait one minute and try again.";
  if (status >= 500) return "The supplier's server had an error. Try again in a few minutes.";
  return message || `The supplier request failed (HTTP ${status}).`;
}

const KIND: Record<number, DsbdApiError["kind"]> = { 401: "auth", 403: "forbidden", 422: "validation", 429: "rate_limit" };

export type DsbdRequest = { method?: "GET" | "POST"; query?: Record<string, string | number | undefined>; body?: unknown; withSecret?: boolean };
export type DsbdCall = <T = Record<string, unknown>>(path: string, request?: DsbdRequest) => Promise<T>;

/** Gate in front of every rate-limited call (see limiter.ts). Order creation does not count toward the limit. */
export type DsbdLimiter = { acquire: (kind: string) => Promise<void> };

export function createDsbdCall(options: { env?: DsbdEnv; fetchImpl?: typeof fetch; limiter?: DsbdLimiter } = {}): DsbdCall {
  const env = options.env ?? process.env;
  const { apiKey, secretKey } = dsbdCredentials(env);
  const base = (env.DROPSHIPPING_BD_API_BASE?.trim() || DSBD_DEFAULT_BASE).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  return async <T,>(path: string, request: DsbdRequest = {}) => {
    if (!apiKey || (request.withSecret !== false && !secretKey)) throw new DsbdApiError("Dropshipping.com.bd API credentials are not set in Vercel.", 0, "config");
    const url = new URL(`${base}${path}`);
    if (url.protocol !== "https:") throw new DsbdApiError("The supplier API address must use HTTPS.", 0, "config");
    for (const [key, value] of Object.entries(request.query ?? {})) if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
    const headers: Record<string, string> = { "api-key": apiKey, Accept: "application/json" };
    if (request.withSecret !== false) headers["secret-key"] = secretKey;
    if (request.body !== undefined) headers["Content-Type"] = "application/json";
    const isOrder = request.method === "POST";
    if (!isOrder && options.limiter) await options.limiter.acquire(path);
    let response: Response;
    try {
      response = await fetchImpl(url, { method: request.method ?? "GET", headers, body: request.body === undefined ? undefined : JSON.stringify(request.body), signal: AbortSignal.timeout(25_000), cache: "no-store", redirect: "error" });
    } catch (error) {
      throw new DsbdApiError(redactSecrets(`Could not reach the supplier: ${error instanceof Error ? error.message : "network error"}.`, env), 0, "network");
    }
    const body: unknown = await response.json().catch(() => null);
    const record = body && typeof body === "object" ? body as Record<string, unknown> : null;
    if (!response.ok) throw new DsbdApiError(redactSecrets(dsbdErrorMessage(body, response.status), env), response.status, KIND[response.status] ?? (response.status >= 500 ? "server" : "refused"), body);
    // HTTP 200 with status:false = the supplier refused (e.g. "Product code … not found." — nothing was created).
    if (record && record.status === false) throw new DsbdApiError(redactSecrets(typeof record.message === "string" ? record.message : "The supplier refused the request.", env), response.status, "refused", body);
    if (!record) throw new DsbdApiError("The supplier returned an unreadable response.", response.status, "server");
    return record as T;
  };
}
