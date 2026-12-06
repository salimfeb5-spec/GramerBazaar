/**
 * Production wiring for CJ background work: job handlers, the worker trigger used after webhooks
 * and payments, the payment hook, and the scheduled (cron) sync. Everything here is a no-op when
 * the module is off, disconnected or under emergency stop — except queueing paid orders, which is
 * pure database work so no paid order is ever lost while CJ is paused.
 */
import { prisma } from "@/lib/prisma";
import { cjOperationsBlocked } from "@/lib/cj/control";
import { cjLog } from "@/lib/cj/log";
import { enqueueCjJob, pruneCjJobs, runCjWorker, type CjJobHandler, type CjJobType } from "@/lib/cj/jobs";
import { createCjOrderRemote, openCjOrderIds, queueCjOrderForPaidOrder, syncCjOrder, type CjOrderDeps } from "@/lib/cj/orders";
import { syncCjProducts, type CjSyncScope } from "@/lib/cj/sync";
import { cjAuth, cjCall } from "@/lib/cj/service";
import type { CjTrackingEffects } from "@/lib/cj/tracking";
import { runAfterResponse } from "@/lib/run-after-response";
import { cjFulfilledVendorIds } from "@/lib/cj/official-store";

async function notifyAdmins(title: string, body: string) {
  const { notifyAdmins: notify } = await import("@/lib/return-workflow");
  await notify(title, body);
}

/** Real side effects for tracking: existing shipment emails, EasyPost (if configured), delivery workflow. */
export function cjTrackingEffects(): CjTrackingEffects {
  return {
    async sendShipmentEmail(input) {
      const { sendShipmentEmail } = await import("@/lib/shipment-emails");
      await sendShipmentEmail(input);
    },
    async registerCarrierTracker(input) {
      if (!process.env.EASYPOST_API_KEY) return;
      const { createEasyPostTracker, normalizeEasyPostStatus } = await import("@/lib/easypost");
      const { applyEasyPostTracker } = await import("@/lib/easypost-workflow");
      const tracker = await createEasyPostTracker({ carrier: input.carrier, trackingNumber: input.trackingNumber });
      await prisma.shipment.update({
        where: { id: input.shipmentId },
        data: { easypostTrackerId: tracker.id, easypostCarrier: tracker.carrier ?? null, easypostStatus: tracker.status ?? null, easypostSyncStatus: "ACTIVE", status: normalizeEasyPostStatus(tracker.status, tracker.status_detail) }
      });
      await applyEasyPostTracker(tracker);
    },
    async startReturnWindow(tx, orderId) {
      const { startReturnWindowWhenAllShipmentsDelivered } = await import("@/lib/shipment-delivery-workflow");
      return startReturnWindowWhenAllShipmentsDelivered(tx, orderId, "courier");
    }
  };
}

export function cjOrderDeps(): CjOrderDeps {
  return { db: prisma, call: cjCall, notifyAdmins, tracking: cjTrackingEffects() };
}

const payloadOf = (job: { payload: unknown }) => (job.payload && typeof job.payload === "object" ? job.payload as Record<string, unknown> : {});

export function cjJobHandlers(): Partial<Record<CjJobType, CjJobHandler>> {
  const orderDeps = cjOrderDeps();
  const productSync = (scope: CjSyncScope, type: CjJobType): CjJobHandler => async (job) => {
    const cursor = typeof payloadOf(job).cursor === "string" ? String(payloadOf(job).cursor) : null;
    const run = await syncCjProducts({ db: prisma, call: cjCall }, { scope, cursor, timeBudgetMs: 40_000 });
    return {
      result: { processed: run.processed, updated: run.updated, failed: run.failed, done: run.done },
      followUp: run.nextCursor ? [{ type, payload: { cursor: run.nextCursor }, dedupeKey: `sync-all:${scope}` }] : []
    };
  };
  return {
    CREATE_ORDER: async (job) => ({ result: await createCjOrderRemote(orderDeps, String(payloadOf(job).cjOrderRowId)) }),
    SYNC_ORDER: async (job) => ({ result: await syncCjOrder(orderDeps, String(payloadOf(job).cjOrderRowId)) }),
    SYNC_OPEN_ORDERS: async () => {
      const ids = await openCjOrderIds(prisma);
      return { result: { orders: ids.length }, followUp: ids.map((id) => ({ type: "SYNC_ORDER" as const, payload: { cjOrderRowId: id }, dedupeKey: `sync-order:${id}` })) };
    },
    SYNC_STOCK: productSync("stock", "SYNC_STOCK"),
    SYNC_PRICE: productSync("price", "SYNC_PRICE"),
    SYNC_DETAILS: productSync("details", "SYNC_DETAILS"),
    SYNC_PRODUCT: async (job) => {
      const payload = payloadOf(job);
      const scope = payload.scope === "details" ? "details" : payload.scope === "price" ? "price" : "stock";
      const run = await syncCjProducts({ db: prisma, call: cjCall }, { scope, productIds: [String(payload.productId)], timeBudgetMs: 30_000 });
      return { result: { processed: run.processed, updated: run.updated, failed: run.failed } };
    },
    REFRESH_TOKEN: async () => {
      const token = await cjAuth.getAccessToken();
      return { result: { refreshed: token.refreshed } };
    }
  };
}

/** Runs the queue now if CJ operations are allowed. Returns why it did not run otherwise. */
export async function runCjQueueNow(options: { budgetMs?: number; types?: readonly CjJobType[] } = {}) {
  const blocked = await cjOperationsBlocked(prisma);
  if (blocked) return { ran: false, reason: blocked, processed: 0, succeeded: 0, failed: 0, dead: 0, remaining: 0 };
  return runCjWorker({ db: prisma, handlers: cjJobHandlers(), notifyAdmins }, options);
}

/** After a webhook/payment response is sent: process due jobs for a short while. Never throws. */
export function kickCjWorker(types?: readonly CjJobType[]) {
  runAfterResponse(() => runCjQueueNow({ budgetMs: 25_000, types }));
}

/**
 * Payment hook (Stripe webhook and PayPal/Venmo completion call this once an order is newly PAID).
 * Queues the CJ order (DB only), then tries to create it right after the response.
 * Never throws and never delays or breaks the customer's payment.
 */
export async function onOrderPaidForCj(orderId: string) {
  await onOrderReadyForCj(orderId, "paid");
}

/**
 * Cash-on-delivery hook (checkout calls this right after a COD order is placed): same as the payment
 * hook — the CJ order is created unpaid (payType 3); paying CJ stays an admin action in CJ → Orders.
 */
export async function onCashOnDeliveryOrderPlacedForCj(orderId: string) {
  await onOrderReadyForCj(orderId, "cash on delivery");
}

async function onOrderReadyForCj(orderId: string, reason: string) {
  try {
    const queued = await queueCjOrderForPaidOrder(prisma, orderId);
    if (queued?.created) kickCjWorker(["CREATE_ORDER"]);
  } catch (error) {
    console.error("[cj] Could not queue the CJ order; the daily CJ sync will pick it up.", { orderId, error: error instanceof Error ? error.message : "unexpected error" });
    await cjLog("ORDER", "ERROR", `Could not queue CJ order for ${reason} order ${orderId}: ${error instanceof Error ? error.message : "error"}. The scheduled sync retries.`, { ref: orderId });
  }
}

/**
 * Scheduled sync (cron). Queues the routine work and runs the queue for the time budget:
 * token refresh, missed paid orders, order status + tracking, stock (daily), prices (daily),
 * product details (weekly), housekeeping, and health alerts for admins.
 */
export async function runCjScheduledSync(options: { budgetMs?: number; now?: Date } = {}) {
  const now = options.now ?? new Date();
  await prisma.cjConnection.updateMany({ where: { id: "default" }, data: { lastCronAt: now } }).catch(() => undefined);
  const blocked = await cjOperationsBlocked(prisma);
  const queued: string[] = [];

  // Paid orders whose payment hook failed (or that were paid while CJ was off) are queued first. DB only.
  const missed = await findPaidOrdersMissingCjOrder(now);
  for (const orderId of missed) if ((await queueCjOrderForPaidOrder(prisma, orderId))?.created) queued.push(`order ${orderId}`);
  const staleCreating = await prisma.cjOrder.updateMany({ where: { status: "CREATING", cjOrderId: null, updatedAt: { lt: new Date(now.getTime() - 10 * 60_000) } }, data: { status: "QUEUED" } });
  const waiting = await prisma.cjOrder.findMany({ where: { status: "QUEUED" }, select: { id: true } });
  for (const row of waiting) await enqueueCjJob(prisma, "CREATE_ORDER", { payload: { cjOrderRowId: row.id }, dedupeKey: `create-order:${row.id}` });

  if (blocked) {
    await cjLog("CRON", "WARN", `Scheduled CJ sync skipped CJ calls: ${blocked} ${waiting.length} paid order(s) are waiting in the queue.`);
    return { ran: false, reason: blocked, queuedPaidOrders: missed.length, waiting: waiting.length };
  }
  const weekly = now.getUTCDay() === 0;
  for (const [type, key] of [["REFRESH_TOKEN", "refresh-token"], ["SYNC_OPEN_ORDERS", "sync-open-orders"], ["SYNC_STOCK", "sync-all:stock"], ["SYNC_PRICE", "sync-all:price"], ...(weekly ? [["SYNC_DETAILS", "sync-all:details"]] : [])] as Array<[CjJobType, string]>) {
    if (await enqueueCjJob(prisma, type, { dedupeKey: key })) queued.push(type);
  }
  const worker = await runCjWorker({ db: prisma, handlers: cjJobHandlers(), notifyAdmins }, { budgetMs: options.budgetMs ?? 240_000 });
  const pruned = await pruneCjJobs(prisma, now);
  await prisma.cjWebhookEvent.deleteMany({ where: { receivedAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } });
  const alerts = await cjHealthAlerts(now);
  if (alerts.length) await notifyAdmins("CJ Integration needs attention", alerts.join(" ")).catch(() => undefined);
  await cjLog("CRON", worker.dead ? "WARN" : "INFO", `Scheduled CJ sync: queued ${queued.length ? queued.join(", ") : "nothing new"}; processed ${worker.processed} job(s) (${worker.failed} retrying, ${worker.dead} failed); ${worker.remaining} still due.${staleCreating.count ? ` Re-queued ${staleCreating.count} stuck order(s).` : ""}`, { detail: { worker, pruned, alerts } });
  return { ran: true, queued, worker, pruned, alerts };
}

/** Paid orders in the last 14 days with Official Store / Sub-Admin store items linked to CJ but no CjOrder row. */
async function findPaidOrdersMissingCjOrder(now: Date) {
  const vendorIds = await cjFulfilledVendorIds(prisma);
  if (!vendorIds.length) return [];
  const rows = await prisma.order.findMany({
    where: {
      OR: [
        { paymentStatus: "PAID", paidAt: { gte: new Date(now.getTime() - 14 * 86_400_000) } },
        // Cash on delivery: placed in the last 14 days and not cancelled.
        { paymentMethod: "CASH_ON_DELIVERY", paymentStatus: "PENDING", status: { notIn: ["CANCELLED", "REFUNDED"] }, createdAt: { gte: new Date(now.getTime() - 14 * 86_400_000) } }
      ],
      cjOrder: null,
      items: { some: { vendorId: { in: vendorIds }, product: { cjLink: { isNot: null } } } }
    },
    select: { id: true },
    take: 200
  });
  return rows.map((row) => row.id);
}

/** Monitoring rules shown on the dashboard and sent to admins by the scheduled sync. */
export async function cjHealthAlerts(now = new Date()) {
  const day = 86_400_000;
  const [awaiting, unconfirmed, attention, stuckPaid, dead, connection] = await Promise.all([
    prisma.cjOrder.count({ where: { status: { in: ["CREATED", "APPROVED"] }, createdAt: { lt: new Date(now.getTime() - day) } } }),
    prisma.cjOrder.count({ where: { status: { in: ["PAY_UNCONFIRMED", "PAYING"] } } }),
    prisma.cjOrder.count({ where: { status: "NEEDS_ATTENTION" } }),
    prisma.cjOrder.count({ where: { status: "PAID", paidAt: { lt: new Date(now.getTime() - 5 * day) } } }),
    prisma.cjJob.count({ where: { status: "DEAD" } }),
    prisma.cjConnection.findUnique({ where: { id: "default" }, select: { refreshTokenExpiresAt: true, accessTokenExpiresAt: true, emergencyStop: true, status: true, enabled: true } })
  ]);
  const alerts: string[] = [];
  if (awaiting) alerts.push(`${awaiting} CJ order(s) have waited over 24 h for approval/payment.`);
  if (unconfirmed) alerts.push(`${unconfirmed} CJ payment(s) are unconfirmed: resync them.`);
  if (attention) alerts.push(`${attention} CJ order(s) need attention.`);
  if (stuckPaid) alerts.push(`${stuckPaid} paid CJ order(s) have no shipment after 5 days.`);
  if (dead) alerts.push(`${dead} CJ background job(s) failed permanently.`);
  if (connection?.emergencyStop) alerts.push("CJ emergency stop is ON.");
  if (connection?.enabled && connection.status !== "CONNECTED") alerts.push("CJ is enabled but not connected.");
  const refreshExpiry = connection?.refreshTokenExpiresAt?.getTime();
  if (refreshExpiry && refreshExpiry - now.getTime() < 14 * day) alerts.push("The CJ refresh token expires within 14 days; Test Connection to renew.");
  return alerts;
}
