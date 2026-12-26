/**
 * Shared runtime pieces for the ResellAPI integration: settings row, audit/history events,
 * the API call factory (with the shared per-minute limiter) and admin permission checks.
 */
import { NextResponse } from "next/server";
import type { PrismaClient, Prisma } from "@prisma/client";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isAdminRole, isOwnerRole } from "@/lib/admin-roles";
import { createRaCall, raConfigured, raDisabledByEnv, raRedact as redactSecrets } from "@/lib/resellapi/client";
import { createDbLimiter } from "@/lib/resellapi/limiter";

export type RaEventType = "IMPORT" | "PRICE" | "SETTINGS" | "CONNECTION" | "SYNC" | "STORE";

export async function raSettings(db: PrismaClient) {
  return db.resellapiSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} });
}

/** History / audit row + server log line. Secrets are redacted; never throws. */
export async function raEvent(db: PrismaClient, input: { type: RaEventType; ok?: boolean; message: string; slug?: string | null; productId?: string | null; actorId?: string | null; actorName?: string | null; detail?: Prisma.InputJsonValue }) {
  const message = redactSecrets(input.message).slice(0, 1000);
  const line = `[dropshipping-bd] ${input.type} ${input.ok === false ? "FAILED" : "OK"}: ${message}`;
  if (input.ok === false) console.error(line); else console.info(line);
  await db.resellapiEvent.create({
    data: { type: input.type, ok: input.ok ?? true, message, slug: input.slug ?? null, productId: input.productId ?? null, actorId: input.actorId ?? null, actorName: input.actorName?.slice(0, 120) ?? null, detail: input.detail }
  }).catch(() => undefined);
  if (input.ok === false) await db.resellapiSettings.upsert({ where: { id: "default" }, create: { id: "default", lastError: message.slice(0, 500) }, update: { lastError: message.slice(0, 500) } }).catch(() => undefined);
}

/** Why supplier API calls cannot run right now, or null. */
export async function raBlocked(db: PrismaClient) {
  if (raDisabledByEnv()) return "RESELLAPI_INTEGRATION_ENABLED=false in Vercel.";
  if (!raConfigured()) return "Add RESELLAPI_API_KEY (Sensitive) in Vercel, then redeploy.";
  const settings = await raSettings(db);
  if (!settings.enabled) return "The ResellAPI integration is switched off on this page.";
  return null;
}

/** API call with the shared limiter. Admin clicks wait at most a few seconds; the scheduled sync up to a minute. */
export function raCall(db: PrismaClient, options: { maxWaitMs?: number } = {}) {
  return createRaCall({ limiter: createDbLimiter(db, { maxWaitMs: options.maxWaitMs ?? 8_000 }) });
}

export type RaActor = { id: string; role: string; name: string; master: boolean };

/**
 * Admin API guard: CSRF/origin + rate limit for mutations, and Master Admin or Sub-Admin.
 * masterOnly → Sub-Admins get 403 (settings, connection test, sync, prices).
 * Vendors and customers never pass (no admin role).
 */
export async function guardRa(request: Request, key: string, options: { mutation?: boolean; masterOnly?: boolean; limit?: number } = {}) {
  if (options.mutation !== false) {
    const blocked = await protectMutation(request, { key: `resellapi-${key}`, limit: options.limit ?? 120, windowMs: 60 * 60 * 1000 });
    if (blocked) return { response: blocked } as const;
  }
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return { response: NextResponse.json({ error: "Admin access is required." }, { status: 403 }) } as const;
  const master = isOwnerRole(session.user.role);
  if (options.masterOnly && !master) return { response: NextResponse.json({ error: "Only the Master Admin can do this." }, { status: 403 }) } as const;
  const actor: RaActor = { id: session.user.id, role: session.user.role, name: session.user.name ?? session.user.email ?? "Admin", master };
  return { actor } as const;
}

/** Prisma errors print the whole query; keep the last line. Secrets redacted. */
export function raErrorText(error: unknown) {
  if (!(error instanceof Error)) return "Unexpected error.";
  const lines = error.message.split("\n").map((line) => line.trim()).filter(Boolean);
  return redactSecrets((/^Invalid `prisma\./.test(lines[0] ?? "") ? `Database error: ${lines[lines.length - 1]}` : error.message)).slice(0, 400);
}
