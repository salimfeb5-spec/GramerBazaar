/**
 * DropBazar BD Partner API client (server only).
 *   Base URL: https://dropbazarbd.com/api/v1   Auth: Authorization: Bearer <DROPBAZAR_API_TOKEN>
 *   Envelope: { success: true, data: … }   Amounts: whole Taka (BDT).
 *   Rate limits: 60 reads/min, POST /orders 20/min, preview 30/min, cancel 10/min.
 */
export const DROPBAZAR_DEFAULT_BASE = "https://dropbazarbd.com/api/v1";

export class DropbazarApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown = null) {
    super(message);
    this.name = "DropbazarApiError";
  }
}

export type DropbazarCall = <T = unknown>(path: string, options?: { method?: "GET" | "POST"; query?: Record<string, string | number | undefined>; body?: unknown; idempotencyKey?: string }) => Promise<T>;

export function dropbazarConfigured(env: Record<string, string | undefined> = process.env) {
  return Boolean(env.DROPBAZAR_API_TOKEN?.trim());
}

export function dropbazarDisabledByEnv(env: Record<string, string | undefined> = process.env) {
  return env.DROPBAZAR_INTEGRATION_ENABLED?.trim().toLowerCase() === "false";
}

/** Error text from a DropBazar error body ({ message } or { errors: { field: [msg] } }). */
export function dropbazarErrorMessage(body: unknown, status: number) {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const errors = record.errors && typeof record.errors === "object" ? Object.values(record.errors as Record<string, unknown>).flat().filter((v) => typeof v === "string") : [];
    const message = typeof record.message === "string" ? record.message : "";
    if (message || errors.length) return [message, ...errors].filter(Boolean).join(" ").slice(0, 500);
  }
  if (status === 401) return "DropBazar rejected the API token (missing or invalid).";
  if (status === 403) return "The DropBazar token lacks permission, or the DropBazar account is not approved.";
  if (status === 429) return "DropBazar rate limit reached; try again in a minute.";
  return `DropBazar request failed (HTTP ${status}).`;
}

export function createDropbazarCall(options: { token?: string; baseUrl?: string; fetchImpl?: typeof fetch } = {}): DropbazarCall {
  const token = options.token ?? process.env.DROPBAZAR_API_TOKEN?.trim() ?? "";
  const base = (options.baseUrl ?? process.env.DROPBAZAR_API_BASE ?? DROPBAZAR_DEFAULT_BASE).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  return async <T,>(path: string, request: Parameters<DropbazarCall>[1] = {}) => {
    if (!token) throw new DropbazarApiError("DROPBAZAR_API_TOKEN is not set.", 401);
    const url = new URL(`${base}${path}`);
    for (const [key, value] of Object.entries(request.query ?? {})) if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
    if (request.body !== undefined) headers["Content-Type"] = "application/json";
    if (request.idempotencyKey) headers["Idempotency-Key"] = request.idempotencyKey;
    let response: Response;
    try {
      response = await fetchImpl(url, { method: request.method ?? "GET", headers, body: request.body === undefined ? undefined : JSON.stringify(request.body), signal: AbortSignal.timeout(25_000), cache: "no-store" });
    } catch (error) {
      throw new DropbazarApiError(`Could not reach DropBazar: ${error instanceof Error ? error.message : "network error"}.`, 0);
    }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok || (body && typeof body === "object" && (body as Record<string, unknown>).success === false)) {
      throw new DropbazarApiError(dropbazarErrorMessage(body, response.status), response.status, body);
    }
    return (body && typeof body === "object" && "data" in body ? (body as { data: unknown }).data : body) as T;
  };
}
