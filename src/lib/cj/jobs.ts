/**
 * CJ background job queue (database-backed, no extra infrastructure).
 *
 * - enqueueCjJob: idempotent per dedupeKey (a partial unique index allows one open job per key).
 * - runCjWorker: one worker at a time across all servers (lease row on CjConnection), so CJ's
 *   1 request/second limit holds. Each job is claimed with FOR UPDATE SKIP LOCKED; a job whose
 *   worker died (lockedUntil passed) is picked up again.
 * - Failures retry with exponential backoff (1, 2, 4, 8 … min, max 6 h). After maxAttempts the job
 *   is DEAD: it shows under Failed jobs with a Retry button, and admins are notified.
 * - Jobs never move money: there is no PAY job type. Paying CJ is an admin click only.
 */
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { cjLog } from "@/lib/cj/log";

export type CjJobType = "CREATE_ORDER" | "SYNC_ORDER" | "SYNC_OPEN_ORDERS" | "SYNC_STOCK" | "SYNC_PRICE" | "SYNC_DETAILS" | "SYNC_PRODUCT" | "REFRESH_TOKEN";
export const CJ_JOB_TYPES: readonly CjJobType[] = ["CREATE_ORDER", "SYNC_ORDER", "SYNC_OPEN_ORDERS", "SYNC_STOCK", "SYNC_PRICE", "SYNC_DETAILS", "SYNC_PRODUCT", "REFRESH_TOKEN"];

export type CjJobRow = { id: string; type: string; payload: unknown; attempts: number; maxAttempts: number; dedupeKey: string | null };
/** A handler returns a JSON-able result. Throw to retry. Return { requeue } to chain a follow-up. */
export type CjJobHandler = (job: CjJobRow) => Promise<{ result?: unknown; followUp?: Array<{ type: CjJobType; payload?: unknown; dedupeKey?: string | null; runAt?: Date }> } | void>;

export class CjJobPermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CjJobPermanentError";
  }
}

type Db = PrismaClient;

export const LEASE_MS = 5 * 60_000;
export const JOB_LOCK_MS = 3 * 60_000;

export function backoffMs(attempts: number) {
  return Math.min(6 * 60 * 60_000, 60_000 * 2 ** Math.max(0, attempts - 1));
}

function isUniqueViolation(error: unknown) {
  const code = (error as { code?: unknown })?.code;
  const message = error instanceof Error ? error.message : "";
  return code === "P2002" || code === "23505" || /unique constraint|duplicate key/i.test(message);
}

/** Adds a job unless an open job with the same dedupeKey exists. Returns the job id or null. */
export async function enqueueCjJob(db: Pick<Db, "cjJob">, type: CjJobType, options: { payload?: unknown; dedupeKey?: string | null; runAt?: Date; maxAttempts?: number } = {}) {
  try {
    const job = await db.cjJob.create({
      data: {
        type,
        dedupeKey: options.dedupeKey ?? null,
        payload: options.payload === undefined ? undefined : (options.payload as Prisma.InputJsonValue),
        runAt: options.runAt ?? new Date(),
        maxAttempts: options.maxAttempts ?? 5
      },
      select: { id: true }
    });
    return job.id;
  } catch (error) {
    if (isUniqueViolation(error)) return null;
    throw error;
  }
}

async function acquireLease(db: Db, leaseId: string, now: Date) {
  await db.cjConnection.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} });
  const claimed = await db.cjConnection.updateMany({
    where: { id: "default", emergencyStop: false, OR: [{ workerLeaseUntil: null }, { workerLeaseUntil: { lt: now } }] },
    data: { workerLeaseUntil: new Date(now.getTime() + LEASE_MS), workerLeaseId: leaseId }
  });
  return claimed.count === 1;
}

async function renewLease(db: Db, leaseId: string, now: Date) {
  const renewed = await db.cjConnection.updateMany({ where: { id: "default", workerLeaseId: leaseId, emergencyStop: false }, data: { workerLeaseUntil: new Date(now.getTime() + LEASE_MS) } });
  return renewed.count === 1;
}

async function releaseLease(db: Db, leaseId: string) {
  await db.cjConnection.updateMany({ where: { id: "default", workerLeaseId: leaseId }, data: { workerLeaseUntil: null, workerLeaseId: null, lastWorkerRunAt: new Date() } }).catch(() => undefined);
}

async function claimNext(db: Db, now: Date, types?: readonly string[]) {
  const lockedUntil = new Date(now.getTime() + JOB_LOCK_MS);
  const rows = await db.$queryRawUnsafe<CjJobRow[]>(
    `UPDATE "CjJob" SET "status" = 'RUNNING', "attempts" = "attempts" + 1, "lockedUntil" = $1, "updatedAt" = $2
     WHERE "id" = (
       SELECT "id" FROM "CjJob"
       WHERE (("status" = 'PENDING' AND "runAt" <= $2) OR ("status" = 'RUNNING' AND "lockedUntil" < $2))
       ${types?.length ? `AND "type" = ANY($3::text[])` : ""}
       ORDER BY "runAt" ASC, "createdAt" ASC
       LIMIT 1 FOR UPDATE SKIP LOCKED
     )
     RETURNING "id", "type", "payload", "attempts", "maxAttempts", "dedupeKey"`,
    lockedUntil, now, ...(types?.length ? [types] : [])
  );
  return rows[0] ?? null;
}

export type CjWorkerDeps = {
  db: Db;
  handlers: Partial<Record<CjJobType, CjJobHandler>>;
  now?: () => Date;
  log?: typeof cjLog;
  notifyAdmins?: (title: string, body: string) => Promise<void>;
};

export type CjWorkerResult = { ran: boolean; reason?: string; processed: number; succeeded: number; failed: number; dead: number; remaining: number };

/** Processes due jobs until the time budget is used. Safe to call from many places at once. */
export async function runCjWorker(deps: CjWorkerDeps, options: { budgetMs?: number; maxJobs?: number; types?: readonly CjJobType[] } = {}): Promise<CjWorkerResult> {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? cjLog;
  const started = now().getTime();
  const budget = options.budgetMs ?? 50_000;
  const leaseId = randomUUID();
  const result: CjWorkerResult = { ran: false, processed: 0, succeeded: 0, failed: 0, dead: 0, remaining: 0 };
  if (!(await acquireLease(deps.db, leaseId, now()))) return { ...result, reason: "Another worker is running, or the emergency stop is on." };
  result.ran = true;
  try {
    while (now().getTime() - started < budget && result.processed < (options.maxJobs ?? 500)) {
      if (!(await renewLease(deps.db, leaseId, now()))) { result.reason = "Stopped: emergency stop or lease lost."; break; }
      const job = await claimNext(deps.db, now(), options.types);
      if (!job) break;
      result.processed += 1;
      const handler = deps.handlers[job.type as CjJobType];
      try {
        if (!handler) throw new CjJobPermanentError(`No handler for job type ${job.type}.`);
        const outcome = (await handler(job)) ?? {};
        await deps.db.cjJob.update({
          where: { id: job.id },
          data: { status: "DONE", lockedUntil: null, finishedAt: now(), lastError: null, result: outcome.result === undefined ? undefined : (JSON.parse(JSON.stringify(outcome.result)) as Prisma.InputJsonValue) }
        });
        for (const next of outcome.followUp ?? []) await enqueueCjJob(deps.db, next.type, { payload: next.payload, dedupeKey: next.dedupeKey, runAt: next.runAt });
        result.succeeded += 1;
      } catch (error) {
        const message = (error instanceof Error ? error.message : "Job failed.").slice(0, 1000);
        const permanent = error instanceof CjJobPermanentError;
        const dead = permanent || job.attempts >= job.maxAttempts;
        await deps.db.cjJob.update({
          where: { id: job.id },
          data: dead
            ? { status: "DEAD", lockedUntil: null, finishedAt: now(), lastError: message }
            : { status: "PENDING", lockedUntil: null, lastError: message, runAt: new Date(now().getTime() + backoffMs(job.attempts)) }
        });
        if (dead) {
          result.dead += 1;
          await log("JOB", "ERROR", `Job ${job.type} failed permanently after ${job.attempts} attempt(s): ${message}`, { ref: job.id, detail: { payload: job.payload } });
          await deps.notifyAdmins?.("CJ background job failed", `${job.type} failed after ${job.attempts} attempt(s): ${message} Retry it in CJ Integration → Jobs.`).catch(() => undefined);
        } else {
          result.failed += 1;
          await log("JOB", "WARN", `Job ${job.type} attempt ${job.attempts}/${job.maxAttempts} failed, will retry: ${message}`, { ref: job.id });
        }
      }
    }
    result.remaining = await deps.db.cjJob.count({ where: { status: { in: ["PENDING", "RUNNING"] }, runAt: { lte: now() } } });
  } finally {
    await releaseLease(deps.db, leaseId);
  }
  return result;
}

/** Admin: put a DEAD/FAILED/CANCELLED job back in the queue now. */
export async function retryCjJob(db: Pick<Db, "cjJob">, id: string) {
  const updated = await db.cjJob.updateMany({ where: { id, status: { in: ["DEAD", "FAILED", "CANCELLED"] } }, data: { status: "PENDING", attempts: 0, runAt: new Date(), lastError: null, finishedAt: null, lockedUntil: null } });
  return updated.count === 1;
}

/** Admin: cancel a job that has not started. */
export async function cancelCjJob(db: Pick<Db, "cjJob">, id: string) {
  const updated = await db.cjJob.updateMany({ where: { id, status: { in: ["PENDING", "DEAD", "FAILED"] } }, data: { status: "CANCELLED", finishedAt: new Date(), lockedUntil: null } });
  return updated.count === 1;
}

/** Housekeeping: delete finished jobs older than 30 days. */
export async function pruneCjJobs(db: Pick<Db, "cjJob">, now = new Date()) {
  const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60_000);
  const deleted = await db.cjJob.deleteMany({ where: { status: { in: ["DONE", "CANCELLED"] }, finishedAt: { lt: cutoff } } });
  return deleted.count;
}
