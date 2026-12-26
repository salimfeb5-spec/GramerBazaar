/**
 * ResellAPI.com client — server only.
 *
 * Public documentation (resellapi.com → API):
 *   Base:     https://api.resellapi.com/api/v1   (override: RESELLAPI_API_BASE, HTTPS only)
 *   Auth:     X-API-Key header (keys start with "dsh_"), from the Vercel variable RESELLAPI_API_KEY
 *   Read-only endpoints: /products, /products/:slug, /products/changes, /categories, /sources, /subscription/verify
 *   Envelope: { success: true | false, data, meta?, message? }
 * There is no order endpoint: supplier orders are fulfilled manually.
 * The key is never returned to the browser, put in a URL or written to a log.
 */
export const RESELLAPI_DEFAULT_BASE = "https://api.resellapi.com/api/v1";

export type RaEnv = Record<string, string | undefined>;

export const raApiKey = (env: RaEnv = process.env) => env.RESELLAPI_API_KEY?.trim() ?? "";
export const raConfigured = (env: RaEnv = process.env) => Boolean(raApiKey(env));
export const raDisabledByEnv = (env: RaEnv = process.env) => env.RESELLAPI_INTEGRATION_ENABLED?.trim().toLowerCase() === "false";

export class RaApiError extends Error {
  constructor(message: string, readonly status: number, readonly kind: "auth" | "subscription" | "not_found" | "validation" | "rate_limit" | "server" | "network" | "refused" | "config", readonly body: unknown = null) {
    super(message);
    this.name = "RaApiError";
  }
}

/** Never let the key reach a message, a log line or the browser. */
export function raRedact(text: string, env: RaEnv = process.env) {
  const key = raApiKey(env);
  let out = key.length >= 6 ? text.split(key).join("[redacted]") : text;
  out = out.replace(/dsh_[A-Za-z0-9]{8,}/g, "dsh_[redacted]");
  return out;
}

export function raErrorMessage(body: unknown, status: number) {
  const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
  // Documented error shape: { success:false, error:"…", code:"SUBSCRIPTION_EXPIRED" }.
  const raw = typeof record.error === "string" ? record.error : typeof record.message === "string" ? record.message : record.error && typeof record.error === "object" && typeof (record.error as Record<string, unknown>).message === "string" ? String((record.error as Record<string, unknown>).message) : "";
  const message = raw.trim().slice(0, 300);
  const code = typeof record.code === "string" ? record.code : "";
  if (status === 401) return `ResellAPI rejected the API key${code ? ` (${code})` : ""}${message ? `: ${message}` : ""}. Check RESELLAPI_API_KEY in Vercel.`;
  if (code === "SUBSCRIPTION_EXPIRED") return "The ResellAPI subscription has expired (SUBSCRIPTION_EXPIRED). Renew the plan in the ResellAPI dashboard.";
  if (code === "ACCOUNT_NOT_APPROVED") return "The ResellAPI account is not approved yet (ACCOUNT_NOT_APPROVED).";
  if (status === 402 || status === 403) return `ResellAPI refused access${code ? ` (${code})` : ""}${message ? `: ${message}` : ""}. The plan may have expired.`;
  if (status === 429) return `ResellAPI's daily request limit for this key was reached${code ? ` (${code})` : ""}${message ? `: ${message}` : ""}. Try again after it resets.`;
  if (status === 404) return message || "Not found at ResellAPI.";
  if (status >= 500) return "ResellAPI's server had an error. Try again later.";
  return message || `ResellAPI request failed (HTTP ${status}).`;
}

const KIND: Record<number, RaApiError["kind"]> = { 401: "auth", 402: "subscription", 403: "subscription", 404: "not_found", 422: "validation", 400: "validation", 429: "rate_limit" };

export type RaRequest = { query?: Record<string, string | number | undefined> };
export type RaCall = <T = Record<string, unknown>>(path: string, request?: RaRequest) => Promise<T>;
export type RaLimiter = { acquire: (kind: string) => Promise<void> };

export function createRaCall(options: { env?: RaEnv; fetchImpl?: typeof fetch; limiter?: RaLimiter } = {}): RaCall {
  const env = options.env ?? process.env;
  const key = raApiKey(env);
  const base = (env.RESELLAPI_API_BASE?.trim() || RESELLAPI_DEFAULT_BASE).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  return async <T,>(path: string, request: RaRequest = {}) => {
    if (!key) throw new RaApiError("RESELLAPI_API_KEY is not set in Vercel.", 0, "config");
    const url = new URL(`${base}${path}`);
    if (url.protocol !== "https:") throw new RaApiError("The ResellAPI address must use HTTPS.", 0, "config");
    for (const [name, value] of Object.entries(request.query ?? {})) if (value !== undefined && value !== "") url.searchParams.set(name, String(value));
    if (options.limiter) await options.limiter.acquire(path.split("?")[0]);
    let response: Response;
    try {
      // GET only: ResellAPI is read-only product data. The key travels in a header, never in the URL.
      response = await fetchImpl(url, { method: "GET", headers: { "X-API-Key": key, Accept: "application/json" }, signal: AbortSignal.timeout(20_000), cache: "no-store", redirect: "error" });
    } catch (error) {
      throw new RaApiError(raRedact(`Could not reach ResellAPI: ${error instanceof Error ? error.message : "network error"}.`, env), 0, "network");
    }
    const body: unknown = await response.json().catch(() => null);
    const record = body && typeof body === "object" ? body as Record<string, unknown> : null;
    if (!response.ok) throw new RaApiError(raRedact(raErrorMessage(body, response.status), env), response.status, KIND[response.status] ?? (response.status >= 500 ? "server" : "refused"), body);
    if (record && record.success === false) {
      const message = raRedact(raErrorMessage(body, response.status), env);
      throw new RaApiError(message, response.status, /subscri|expire|plan|renew/i.test(message) ? "subscription" : "refused", body);
    }
    if (!record) throw new RaApiError("ResellAPI returned an unreadable response.", response.status, "server");
    return record as T;
  };
}
