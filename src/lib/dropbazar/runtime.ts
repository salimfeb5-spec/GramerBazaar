/**
 * Production wiring for DropBazar BD: checkout/payment hooks, the scheduled sync and "run now".
 * Hooks never throw and never delay the customer's checkout or payment.
 */
import { prisma } from "@/lib/prisma";
import { cjTrackingEffects } from "@/lib/cj/runtime";
import { createDropbazarCall, dropbazarConfigured, dropbazarDisabledByEnv } from "@/lib/dropbazar/client";
import { listDropbazarProducts } from "@/lib/dropbazar/catalog";
import { importDropbazarProduct, importProblems, refreshDropbazarProduct } from "@/lib/dropbazar/import";
import { dropbazarLog, dropbazarSettings } from "@/lib/dropbazar/log";
import { forwardDropbazarOrder, openDropbazarOrderIds, queueDropbazarOrder, syncDropbazarOrder, type DropbazarOrderDeps } from "@/lib/dropbazar/orders";
import { runAfterResponse } from "@/lib/run-after-response";

export function dropbazarOrderDeps(): DropbazarOrderDeps {
  return { db: prisma, call: createDropbazarCall(), tracking: cjTrackingEffects() };
}

/** Why DropBazar API calls cannot run right now, or null. */
export async function dropbazarBlocked() {
  if (dropbazarDisabledByEnv()) return "DROPBAZAR_INTEGRATION_ENABLED=false.";
  if (!dropbazarConfigured()) return "DROPBAZAR_API_TOKEN is not set.";
  const settings = await dropbazarSettings();
  if (!settings.enabled) return "DropBazar integration is switched off in Admin → DropBazar.";
  return null;
}

/** Checkout (cash on delivery) and payment hooks: queue (DB only), then forward right after the response. */
export async function onOrderReadyForDropbazar(orderId: string) {
  try {
    const row = await queueDropbazarOrder(prisma, orderId);
    if (!row || row.status !== "QUEUED") return;
    const settings = await dropbazarSettings();
    if (!settings.autoForwardOrders) return;
    runAfterResponse(async () => {
      if (await dropbazarBlocked()) return;
      await forwardDropbazarOrder(dropbazarOrderDeps(), row.id);
    });
  } catch (error) {
    await dropbazarLog("ERROR", `Could not queue DropBazar order for ${orderId}; the scheduled sync retries.`, error instanceof Error ? error.message : error);
  }
}

/** Cash-on-delivery orders with DropBazar products in the last 14 days that have no DropBazar row. */
async function ordersMissingDropbazarRow(now: Date) {
  const rows = await prisma.order.findMany({
    where: {
      createdAt: { gte: new Date(now.getTime() - 14 * 86_400_000) },
      dropbazarOrder: null,
      OR: [{ paymentMethod: "CASH_ON_DELIVERY", paymentStatus: "PENDING", status: { notIn: ["CANCELLED", "REFUNDED"] } }, { paymentStatus: "PAID" }],
      items: { some: { product: { dropbazarLink: { isNot: null } } } }
    },
    select: { id: true },
    take: 100
  });
  return rows.map((row) => row.id);
}

type Budget = { deadline: number };
const timeLeft = (budget: Budget, reserveMs = 5_000) => Date.now() < budget.deadline - reserveMs;

export async function forwardQueuedDropbazarOrders(budget: Budget, options: { force?: boolean } = {}) {
  const settings = await dropbazarSettings();
  const now = new Date();
  for (const orderId of await ordersMissingDropbazarRow(now)) await queueDropbazarOrder(prisma, orderId);
  if (!settings.autoForwardOrders && !options.force) return { sent: 0, attention: 0, waiting: await prisma.dropbazarOrder.count({ where: { status: "QUEUED" } }) };
  const queued = await prisma.dropbazarOrder.findMany({ where: { status: "QUEUED" }, select: { id: true }, orderBy: { createdAt: "asc" }, take: 15 });
  let sent = 0, attention = 0;
  const deps = dropbazarOrderDeps();
  for (const row of queued) {
    if (!timeLeft(budget)) break;
    const result = await forwardDropbazarOrder(deps, row.id);
    if (result.status === "SENT") sent += 1;
    if (result.status === "NEEDS_ATTENTION") attention += 1;
  }
  return { sent, attention, waiting: await prisma.dropbazarOrder.count({ where: { status: "QUEUED" } }) };
}

export async function syncOpenDropbazarOrders(budget: Budget) {
  const deps = dropbazarOrderDeps();
  let synced = 0, failed = 0;
  for (const id of await openDropbazarOrderIds(prisma)) {
    if (!timeLeft(budget)) break;
    try { await syncDropbazarOrder(deps, id); synced += 1; } catch (error) { failed += 1; await dropbazarLog("WARN", `Order status sync failed for ${id}.`, error instanceof Error ? error.message : error); }
  }
  await prisma.dropbazarSettings.update({ where: { id: "default" }, data: { lastOrderSyncAt: new Date() } });
  return { synced, failed };
}

/** Stock and price refresh for imported products changed since the last catalog sync. */
export async function refreshImportedDropbazarProducts(budget: Budget) {
  const settings = await dropbazarSettings();
  const call = createDropbazarCall();
  const since = settings.lastCatalogSyncAt ? new Date(settings.lastCatalogSyncAt.getTime() - 60 * 60_000).toISOString() : undefined;
  const startedAt = new Date();
  let refreshed = 0, page = 1, complete = true;
  for (;;) {
    if (!timeLeft(budget, 20_000)) { complete = false; break; }
    const result = await listDropbazarProducts(call, { updatedSince: since, page, perPage: 100 });
    const ids = result.items.map((item) => item.id);
    const linked = new Set((await prisma.dropbazarProductLink.findMany({ where: { supplierId: { in: ids } }, select: { supplierId: true } })).map((row) => row.supplierId));
    for (const product of result.items) if (linked.has(product.id)) { await refreshDropbazarProduct(prisma, product, settings.markupPercent); refreshed += 1; }
    if (!result.items.length || (result.lastPage !== null && page >= result.lastPage) || result.items.length < 100) break;
    page += 1;
  }
  if (complete) await prisma.dropbazarSettings.update({ where: { id: "default" }, data: { lastCatalogSyncAt: startedAt } });
  return { refreshed, complete };
}

/** Imports up to autoImportPerRun new in-stock products from the chosen supplier categories. */
export async function autoImportDropbazarProducts(budget: Budget) {
  const settings = await dropbazarSettings();
  if (!settings.autoImportCategoryIds.length || settings.autoImportPerRun <= 0) return { imported: 0, skipped: 0, failed: 0 };
  const call = createDropbazarCall();
  let imported = 0, skipped = 0, failed = 0;
  for (const categoryId of settings.autoImportCategoryIds) {
    for (let page = 1; page <= 10; page += 1) {
      if (imported >= settings.autoImportPerRun || !timeLeft(budget, 30_000)) return { imported, skipped, failed };
      const result = await listDropbazarProducts(call, { categoryId, page, perPage: 50 });
      const linked = new Set((await prisma.dropbazarProductLink.findMany({ where: { supplierId: { in: result.items.map((item) => item.id) } }, select: { supplierId: true } })).map((row) => row.supplierId));
      for (const product of result.items) {
        if (linked.has(product.id)) continue;
        if (imported >= settings.autoImportPerRun || !timeLeft(budget, 30_000)) return { imported, skipped, failed };
        if (importProblems(product).length) { skipped += 1; continue; }
        try {
          await importDropbazarProduct({ db: prisma, call }, { supplierId: product.id, markupPercent: settings.markupPercent, draft: false, listed: product });
          imported += 1;
        } catch (error) {
          failed += 1;
          await dropbazarLog("ERROR", `Auto-import failed for supplier product ${product.id}: ${error instanceof Error ? error.message : "error"}`);
          if (failed >= 5 && imported === 0) return { imported, skipped, failed, stopped: "5 imports in a row failed; see the latest error." };
        }
      }
      if (!result.items.length || (result.lastPage !== null && page >= result.lastPage)) break;
    }
  }
  return { imported, skipped, failed };
}

/** Scheduled sync (cron) and the admin "Run sync now" button. */
export async function runDropbazarSync(options: { budgetMs?: number; parts?: Array<"orders" | "status" | "catalog" | "import"> } = {}) {
  const blocked = await dropbazarBlocked();
  if (blocked) return { ran: false, reason: blocked };
  const budget = { deadline: Date.now() + (options.budgetMs ?? 240_000) };
  const parts = new Set(options.parts ?? ["orders", "status", "catalog", "import"]);
  const result: Record<string, unknown> = { ran: true };
  const step = async (name: string, work: () => Promise<unknown>) => {
    try { result[name] = await work(); } catch (error) {
      const message = error instanceof Error ? error.message : "error";
      result[name] = { error: message };
      await dropbazarLog("ERROR", `Scheduled sync step "${name}" failed: ${message}`);
    }
  };
  if (parts.has("orders")) await step("orders", () => forwardQueuedDropbazarOrders(budget, { force: false }));
  if (parts.has("status")) await step("status", () => syncOpenDropbazarOrders(budget));
  if (parts.has("catalog")) await step("catalog", () => refreshImportedDropbazarProducts(budget));
  if (parts.has("import")) await step("import", () => autoImportDropbazarProducts(budget));
  await prisma.dropbazarWebhookEvent.deleteMany({ where: { receivedAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } }).catch(() => undefined);
  await dropbazarLog("INFO", "Scheduled sync finished.", result);
  return result;
}
