/**
 * Operational switches for the CJ module:
 *  - env CJ_INTEGRATION_ENABLED=false  → module off everywhere (server kill switch)
 *  - CjConnection.enabled              → admin on/off
 *  - CjConnection.emergencyStop        → admin emergency stop: no CJ API call, queue paused
 * Customer checkout never depends on CJ: when CJ is off, paid orders are still queued and wait.
 */
import type { PrismaClient } from "@prisma/client";
import { cjLog } from "@/lib/cj/log";
import { cjDisabledByEnv } from "@/lib/cj/service";

type Db = Pick<PrismaClient, "cjConnection" | "cjProductLink" | "product" | "$transaction">;

/** Reason CJ API work is blocked right now, or null when it may run. */
export async function cjOperationsBlocked(db: Pick<PrismaClient, "cjConnection">, env: Record<string, string | undefined> = process.env) {
  if (cjDisabledByEnv(env)) return "CJ is disabled on the server (CJ_INTEGRATION_ENABLED=false).";
  const row = await db.cjConnection.findUnique({ where: { id: "default" }, select: { enabled: true, status: true, emergencyStop: true } }).catch(() => null);
  if (!row) return "CJ is not set up yet.";
  if (row.emergencyStop) return "CJ emergency stop is ON. Turn it off in CJ Integration before running CJ actions.";
  if (row.status !== "CONNECTED") return "CJ is not connected. Connect and pass Test Connection first.";
  if (!row.enabled) return "The CJ module is switched off in CJ Integration settings.";
  return null;
}

/**
 * Emergency stop. ON: pauses every CJ call and the job queue. Optionally also pauses sales of CJ
 * products (hidden from the storefront until resumed). OFF: resumes; products paused by the switch
 * come back (products hidden for other reasons stay hidden).
 */
export async function setCjEmergencyStop(db: Db, input: { stop: boolean; reason?: string | null; pauseSales?: boolean; actorId: string | null }) {
  const now = new Date();
  const result = await db.$transaction(async (tx) => {
    await tx.cjConnection.upsert({
      where: { id: "default" },
      create: { id: "default", emergencyStop: input.stop, emergencyStopAt: input.stop ? now : null, emergencyStopReason: input.stop ? input.reason ?? null : null },
      update: { emergencyStop: input.stop, emergencyStopAt: input.stop ? now : null, emergencyStopReason: input.stop ? input.reason ?? null : null, ...(input.stop ? {} : { workerLeaseUntil: null, workerLeaseId: null }) }
    });
    let productsChanged = 0;
    if (input.stop && input.pauseSales) {
      const links = await tx.cjProductLink.findMany({ where: { salesPaused: false, product: { isActive: true } }, select: { id: true, productId: true } });
      if (links.length) {
        await tx.product.updateMany({ where: { id: { in: links.map((link) => link.productId) } }, data: { isActive: false } });
        await tx.cjProductLink.updateMany({ where: { id: { in: links.map((link) => link.id) } }, data: { salesPaused: true } });
      }
      productsChanged = links.length;
    }
    if (!input.stop) {
      // Admin-deleted products (Trash) stay hidden when CJ sales resume.
      const links = await tx.cjProductLink.findMany({ where: { salesPaused: true, product: { deletedAt: null } }, select: { id: true, productId: true } });
      if (links.length) {
        await tx.product.updateMany({ where: { id: { in: links.map((link) => link.productId) } }, data: { isActive: true } });
        await tx.cjProductLink.updateMany({ where: { id: { in: links.map((link) => link.id) } }, data: { salesPaused: false } });
      }
      productsChanged = links.length;
    }
    return { productsChanged };
  });
  await cjLog("AUDIT", input.stop ? "WARN" : "INFO", input.stop
    ? `EMERGENCY STOP turned ON${input.reason ? ` (${input.reason})` : ""}.${input.pauseSales ? ` ${result.productsChanged} CJ product(s) paused on the storefront.` : ""}`
    : `Emergency stop turned OFF.${result.productsChanged ? ` ${result.productsChanged} paused CJ product(s) back on sale.` : ""}`, { actorId: input.actorId });
  return result;
}
