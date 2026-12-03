/**
 * Low-level CJ Open API v2 client. Pure (no database): fetch and sleep are injectable for tests.
 * - Base URL: https://developers.cjdropshipping.com/api2.0/v1 (override with CJ_API_BASE_URL for tests).
 * - Auth header: CJ-Access-Token.
 * - CJ allows 1 request/second per account: calls are serialized with a minimum gap (per server instance).
 * - Retries HTTP 429/5xx and network errors with backoff (max 2 retries). Business errors are not retried.
 * Envelope: { code, result, message, data, requestId } — success when code === 200.
 */
export const CJ_DEFAULT_BASE_URL = "https://developers.cjdropshipping.com/api2.0/v1";
export const CJ_MIN_GAP_MS = 1100;

export function cjBaseUrl(env: Record<string, string | undefined> = process.env) {
  return (env.CJ_API_BASE_URL?.trim() || CJ_DEFAULT_BASE_URL).replace(/\/+$/, "");
}

/** CJ authentication error codes: token invalid / expired / refresh failed. */
export const CJ_AUTH_ERROR_CODES = new Set([1600001, 1600002, 1600003]);

export class CjApiError extends Error {
  constructor(message: string, readonly code: number | null, readonly httpStatus: number | null, readonly requestId: string | null, readonly path: string) {
    super(message);
    this.name = "CjApiError";
  }
  /** CJ answered with a business error: the request definitely did not succeed. */
  get isDefiniteRejection() {
    return this.code !== null && this.code !== 200 && (this.httpStatus === null || this.httpStatus < 500) && this.httpStatus !== 429;
  }
  get isAuthError() {
    return this.httpStatus === 401 || (this.code !== null && CJ_AUTH_ERROR_CODES.has(this.code));
  }
}

export type CjEnvelope<T> = { code?: number; result?: boolean; success?: boolean; message?: string; data?: T; requestId?: string };

export type CjRequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  accessToken?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  baseUrl?: string;
  timeoutMs?: number;
  /** Skip the 1 req/s queue (tests). */
  unthrottled?: boolean;
  /** Total attempts (default 3). Money-moving calls use 1: they are never re-sent automatically. */
  attempts?: number;
};

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Serializes calls on this server instance so CJ's QPS=1 limit is respected.
let queue: Promise<unknown> = Promise.resolve();
let lastCallAt = 0;
function throttled<T>(run: () => Promise<T>, sleep: (ms: number) => Promise<void>): Promise<T> {
  const next = queue.then(async () => {
    const wait = lastCallAt + CJ_MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
    return run();
  });
  queue = next.catch(() => undefined);
  return next;
}

function buildUrl(baseUrl: string, path: string, query?: CjRequestOptions["query"]) {
  const url = new URL(`${baseUrl}${path.startsWith("/") ? path : `/${path}`}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  }
  return url.toString();
}

export async function cjRequest<T>(path: string, options: CjRequestOptions = {}): Promise<T> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? realSleep;
  const url = buildUrl(options.baseUrl ?? cjBaseUrl(), path, options.query);
  const method = options.method ?? (options.body === undefined ? "GET" : "POST");
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.accessToken) headers["CJ-Access-Token"] = options.accessToken;

  const attempt = async (): Promise<T> => {
    let lastError: CjApiError | null = null;
    const maxTries = Math.max(1, Math.min(3, options.attempts ?? 3));
    for (let tryNumber = 0; tryNumber < maxTries; tryNumber += 1) {
      if (tryNumber > 0) await sleep(1500 * tryNumber);
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method,
          headers,
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
          cache: "no-store"
        });
      } catch (error) {
        lastError = new CjApiError(`Could not reach CJ (${error instanceof Error ? error.message : "network error"}).`, null, null, null, path);
        continue;
      }
      const payload = await response.json().catch(() => null) as CjEnvelope<T> | null;
      if (response.status === 429 || response.status >= 500) {
        lastError = new CjApiError(payload?.message || `CJ responded with HTTP ${response.status}.`, payload?.code ?? null, response.status, payload?.requestId ?? null, path);
        continue;
      }
      if (!payload || typeof payload !== "object") {
        throw new CjApiError(`CJ returned an unreadable response (HTTP ${response.status}).`, null, response.status, null, path);
      }
      const ok = response.ok && payload.code === 200 && payload.result !== false && payload.success !== false;
      if (!ok) {
        throw new CjApiError(payload.message || `CJ request failed (code ${payload.code ?? response.status}).`, payload.code ?? null, response.status, payload.requestId ?? null, path);
      }
      return payload.data as T;
    }
    throw lastError ?? new CjApiError("CJ request failed.", null, null, null, path);
  };

  return options.unthrottled ? attempt() : throttled(attempt, sleep);
}
