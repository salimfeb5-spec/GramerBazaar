/**
 * CJ webhooks. CJ signs every message: header `sign` = Base64(HMAC-SHA256(key = openId, raw body)).
 * CJ requires 200 within 3 s and never retries, so the handler only verifies, de-duplicates and
 * queues jobs; the jobs then read the authoritative state from the CJ API (a webhook is a hint,
 * never trusted for money or status by itself). The daily cron reconciles anything missed.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { enqueueCjJob, type CjJobType } from "@/lib/cj/jobs";
import { cjLog } from "@/lib/cj/log";

export const CJ_WEBHOOK_MAX_BYTES = 256 * 1024;

export function signCjWebhook(rawBody: string, openId: string) {
  return createHmac("sha256", openId).update(rawBody, "utf8").digest("base64");
}

export function verifyCjWebhookSignature(rawBody: string, sign: string | null | undefined, openId: string | null | undefined) {
  if (!sign || !openId) return false;
  const expected = Buffer.from(signCjWebhook(rawBody, openId));
  const supplied = Buffer.from(sign.trim());
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

type Message = { messageId?: unknown; type?: unknown; messageType?: unknown; params?: Record<string, unknown> };
const str = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");

function first(params: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = str(params[key]);
    if (value) return value;
  }
  return "";
}

export type CjWebhookOutcome = { status: number; body: Record<string, unknown>; jobs: number };

/**
 * Verifies, de-duplicates and turns a CJ message into queued jobs. Pure DB work, fast.
 * Returns the HTTP answer for CJ.
 */
export async function handleCjWebhook(deps: { db: PrismaClient; openId: string | null; log?: typeof cjLog }, rawBody: string, sign: string | null): Promise<CjWebhookOutcome> {
  const log = deps.log ?? cjLog;
  if (Buffer.byteLength(rawBody, "utf8") > CJ_WEBHOOK_MAX_BYTES) return { status: 413, body: { error: "Payload too large." }, jobs: 0 };
  if (!verifyCjWebhookSignature(rawBody, sign, deps.openId)) {
    await log("WEBHOOK", "WARN", "Rejected a CJ webhook with a missing or invalid signature.");
    return { status: 401, body: { error: "Invalid signature." }, jobs: 0 };
  }
  let message: Message;
  try {
    message = JSON.parse(rawBody) as Message;
  } catch {
    return { status: 400, body: { error: "Invalid JSON." }, jobs: 0 };
  }
  const type = str(message.type).toUpperCase();
  const params = message.params && typeof message.params === "object" ? message.params : {};
  const id = (str(message.messageId) || `sha256:${createHash("sha256").update(rawBody).digest("hex")}`).slice(0, 190);
  try {
    await deps.db.cjWebhookEvent.create({ data: { id, topic: `${type}:${str(message.messageType)}`.slice(0, 100) } });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") return { status: 200, body: { ok: true, duplicate: true }, jobs: 0 };
    throw error;
  }
  await deps.db.cjConnection.updateMany({ where: { id: "default" }, data: { lastWebhookAt: new Date() } });

  const jobs: Array<{ type: CjJobType; payload: unknown; dedupeKey: string }> = [];
  if (type === "ORDER" || type === "LOGISTIC" || type === "LOGISTICS") {
    const cjOrderId = first(params, ["cjOrderId", "orderId", "cjOrderCode"]);
    const orderNumber = first(params, ["orderNumber", "orderNum", "customOrderId"]);
    const trackNumber = first(params, ["trackNumber", "trackingNumber"]);
    const or = [
      ...(cjOrderId ? [{ cjOrderId }] : []),
      ...(orderNumber ? [{ order: { orderNumber } }] : []),
      ...(trackNumber ? [{ trackingNumber: trackNumber }] : [])
    ];
    const rows = or.length ? await deps.db.cjOrder.findMany({ where: { OR: or }, select: { id: true }, take: 5 }) : [];
    for (const row of rows) jobs.push({ type: "SYNC_ORDER", payload: { cjOrderRowId: row.id, reason: `webhook ${type}` }, dedupeKey: `sync-order:${row.id}` });
    if (!rows.length) jobs.push({ type: "SYNC_OPEN_ORDERS", payload: { reason: `webhook ${type} for an unknown order` }, dedupeKey: "sync-open-orders" });
  } else if (type === "STOCK" || type === "PRODUCT" || type === "VARIANT") {
    const pid = first(params, ["pid", "productId"]);
    const vid = first(params, ["vid", "variantId"]);
    const link = pid
      ? await deps.db.cjProductLink.findUnique({ where: { cjPid: pid }, select: { productId: true } })
      : vid ? (await deps.db.cjVariantLink.findUnique({ where: { cjVid: vid }, select: { productLink: { select: { productId: true } } } }))?.productLink ?? null : null;
    if (link) {
      const scope = type === "STOCK" ? "stock" : "details";
      jobs.push({ type: "SYNC_PRODUCT", payload: { productId: link.productId, scope }, dedupeKey: `sync-product:${scope}:${link.productId}` });
    }
  }
  let queued = 0;
  for (const job of jobs) if (await enqueueCjJob(deps.db, job.type, { payload: job.payload, dedupeKey: job.dedupeKey })) queued += 1;
  await deps.db.cjWebhookEvent.update({ where: { id }, data: { processedAt: new Date() } }).catch(() => undefined);
  await log("WEBHOOK", "INFO", `CJ ${type || "unknown"} webhook (${str(message.messageType) || "-"}): ${jobs.length ? `${queued} job(s) queued` : "nothing to do for this store"}.`, { ref: id });
  return { status: 200, body: { ok: true }, jobs: queued };
}

/** Public base URL CJ calls back. Must be HTTPS and reachable (Vercel deployment protection blocks CJ). */
export function cjWebhookUrl(env: Record<string, string | undefined> = process.env) {
  const base = (env.CJ_WEBHOOK_BASE_URL || env.NEXT_PUBLIC_SITE_URL || env.NEXTAUTH_URL || (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : "")).trim().replace(/\/+$/, "");
  return base.startsWith("https://") ? `${base}/api/cj/webhook` : null;
}
