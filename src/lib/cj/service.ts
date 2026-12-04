/**
 * Server-side CJ entry points wired to the database. Everything CJ-related in routes and pages goes
 * through here, so the module can be switched off in one place.
 */
import { prisma } from "@/lib/prisma";
import { createCjAuth, type CjConnectionStore, accessTokenHealth, CjNotConnectedError } from "@/lib/cj/auth";
import { CjApiError } from "@/lib/cj/client";
import { isCjEncryptionConfigured } from "@/lib/cj/crypto";
import { cjLog } from "@/lib/cj/log";
import { DEFAULT_CJ_MARKUP_PERCENT } from "@/lib/cj/pricing";

const CONNECTION_ID = "default";

/** Env kill switch: CJ_INTEGRATION_ENABLED=false disables the module everywhere, whatever the admin setting. */
export function cjDisabledByEnv(env: Record<string, string | undefined> = process.env) {
  return env.CJ_INTEGRATION_ENABLED?.trim().toLowerCase() === "false";
}

export const cjConnectionStore: CjConnectionStore = {
  async load() {
    return prisma.cjConnection.findUnique({
      where: { id: CONNECTION_ID },
      select: { apiKeyEnc: true, accessTokenEnc: true, refreshTokenEnc: true, accessTokenExpiresAt: true, refreshTokenExpiresAt: true, openIdEnc: true, status: true }
    });
  },
  async save(update) {
    await prisma.cjConnection.upsert({ where: { id: CONNECTION_ID }, create: { id: CONNECTION_ID, ...update }, update });
  }
};

export const cjAuth = createCjAuth({ store: cjConnectionStore });

/** Is the module on? Env switch AND admin switch AND a working connection. */
export async function isCjEnabled() {
  if (cjDisabledByEnv()) return false;
  try {
    const row = await prisma.cjConnection.findUnique({ where: { id: CONNECTION_ID }, select: { enabled: true, status: true } });
    return Boolean(row?.enabled && row.status === "CONNECTED");
  } catch {
    // Tables not migrated yet (e.g. a preview database): treat as off, never break the caller.
    return false;
  }
}

/** Safe, secret-free view of the connection for admin pages. */
export async function getCjOverview(now = new Date()) {
  const row = await prisma.cjConnection.findUnique({ where: { id: CONNECTION_ID } });
  return {
    encryptionConfigured: isCjEncryptionConfigured(),
    disabledByEnv: cjDisabledByEnv(),
    status: row?.status ?? "DISCONNECTED",
    hasApiKey: Boolean(row?.apiKeyEnc),
    apiKeyLast4: row?.apiKeyLast4 ?? null,
    accessTokenExpiresAt: row?.accessTokenExpiresAt ?? null,
    refreshTokenExpiresAt: row?.refreshTokenExpiresAt ?? null,
    tokenHealth: accessTokenHealth(row?.accessTokenExpiresAt ?? null, now),
    lastError: row?.lastError ?? null,
    lastCheckedAt: row?.lastCheckedAt ?? null,
    connectedAt: row?.connectedAt ?? null,
    enabled: row?.enabled ?? false,
    markupPercent: row ? Number(row.markupPercent) : DEFAULT_CJ_MARKUP_PERCENT,
    usdToBdtRate: row ? Number(row.usdToBdtRate) : 122,
    processingDaysMin: row?.processingDaysMin ?? 1,
    processingDaysMax: row?.processingDaysMax ?? 3,
    allowNonUsWarehouses: row?.allowNonUsWarehouses ?? false,
    autoApproveAndPay: row?.autoApproveAndPay ?? false,
    webhooksRegisteredAt: row?.webhooksRegisteredAt ?? null
  };
}

export function describeCjError(error: unknown) {
  if (error instanceof CjNotConnectedError) return error.message;
  if (error instanceof Error && error.name === "CjEmergencyStopError") return error.message;
  if (error instanceof CjApiError) {
    if (error.isAuthError) return "CJ rejected the credentials. Check the API key in your CJ account (API tab) and connect again.";
    return `CJ error${error.code ? ` ${error.code}` : ""}: ${error.message}`;
  }
  return error instanceof Error ? error.message : "Unexpected error.";
}

/**
 * Test Connection: obtains a valid token (refreshing if needed) and makes one read-only call
 * (GET /product/getCategory). Records the result on the connection row and in the logs.
 */
export async function testCjConnection(actorId: string | null) {
  const started = Date.now();
  try {
    const token = await cjAuth.getAccessToken();
    const categories = await cjAuth.call<unknown[]>("/product/getCategory", { method: "GET" });
    const latencyMs = Date.now() - started;
    await cjConnectionStore.save({ status: "CONNECTED", lastError: null, lastCheckedAt: new Date() });
    await cjLog("AUTH", "INFO", `Test connection succeeded${token.refreshed ? " (token was refreshed)" : ""}.`, { actorId, detail: { latencyMs, categoryGroups: Array.isArray(categories) ? categories.length : null, refreshed: token.refreshed } });
    return { ok: true as const, latencyMs, refreshed: token.refreshed, categoryGroups: Array.isArray(categories) ? categories.length : null };
  } catch (error) {
    const message = describeCjError(error);
    if (!(error instanceof CjNotConnectedError)) await cjConnectionStore.save({ status: "ERROR", lastError: message, lastCheckedAt: new Date() }).catch(() => undefined);
    await cjLog(error instanceof CjApiError ? "API_ERROR" : "AUTH", "ERROR", `Test connection failed: ${message}`, { actorId, detail: error instanceof CjApiError ? { code: error.code, httpStatus: error.httpStatus, requestId: error.requestId, path: error.path } : undefined });
    return { ok: false as const, error: message };
  }
}

export const CJ_EMERGENCY_STOP_MESSAGE = "CJ emergency stop is ON: all CJ operations are paused. Turn it off on the CJ Shipping dashboard to continue.";

/** CJ product tools need a working connection, the module switched on and no emergency stop. Returns an error or null. */
export async function cjProductToolsBlocked() {
  if (cjDisabledByEnv()) return "CJ is disabled on the server (CJ_INTEGRATION_ENABLED=false).";
  const row = await prisma.cjConnection.findUnique({ where: { id: CONNECTION_ID }, select: { enabled: true, status: true, emergencyStop: true } });
  if (row?.emergencyStop) return CJ_EMERGENCY_STOP_MESSAGE;
  if (row?.status !== "CONNECTED") return "Connect CJ and pass Test Connection first (CJ settings).";
  if (!row.enabled) return "Enable the CJ module in CJ settings first.";
  return null;
}

export class CjEmergencyStopError extends Error {
  constructor(message = CJ_EMERGENCY_STOP_MESSAGE) {
    super(message);
    this.name = "CjEmergencyStopError";
  }
}

/**
 * Authenticated CJ call bound to the stored connection (auto token refresh).
 * Every CJ business call (search, import, sync, orders, payment, tracking, webhooks, jobs) goes through
 * here, so the emergency stop and the server kill switch are enforced at the lowest level.
 * Connect / Test Connection / Disconnect use cjAuth directly so a key can still be revoked while stopped.
 */
export const cjCall: typeof cjAuth.call = async (path, options) => {
  if (cjDisabledByEnv()) throw new CjEmergencyStopError("CJ is disabled on the server (CJ_INTEGRATION_ENABLED=false).");
  const row = await prisma.cjConnection.findUnique({ where: { id: CONNECTION_ID }, select: { emergencyStop: true } });
  if (row?.emergencyStop) throw new CjEmergencyStopError();
  return cjAuth.call(path, options);
};
