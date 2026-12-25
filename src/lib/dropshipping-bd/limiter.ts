/**
 * Shared rate limiter for the supplier's 5-requests-per-minute rule (product, availability, cities and
 * status together). Every server instance (admin clicks, the scheduled sync) goes through one Postgres
 * advisory lock and a log of recent calls, so the site never sends more than LIMIT calls per minute.
 * We stay one under the supplier limit as a safety margin.
 */
import type { PrismaClient } from "@prisma/client";
import type { DsbdLimiter } from "@/lib/dropshipping-bd/client";

export const DSBD_CALLS_PER_MINUTE = 4;
const WINDOW_MS = 60_000;
const LOCK_KEY = 74_115_093; // arbitrary constant, unique to this integration

export class DsbdBusyError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(`The supplier allows only 5 requests per minute. Try again in about ${retryAfterSeconds} seconds.`);
    this.name = "DsbdBusyError";
  }
}

/** Milliseconds to wait before the next call is allowed (0 = now). Pure. */
export function waitBeforeNextCall(recent: Date[], now: number, limit = DSBD_CALLS_PER_MINUTE) {
  const inWindow = recent.map((at) => at.getTime()).filter((at) => now - at < WINDOW_MS).sort((a, b) => a - b);
  if (inWindow.length < limit) return 0;
  return inWindow[inWindow.length - limit] + WINDOW_MS - now + 250;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * maxWaitMs: how long a caller may wait for a free slot (admin clicks: a few seconds; scheduled sync: up to a minute).
 * Beyond that a DsbdBusyError tells the admin when to try again.
 */
export function createDbLimiter(db: PrismaClient, options: { maxWaitMs?: number } = {}): DsbdLimiter {
  const maxWait = options.maxWaitMs ?? 8_000;
  return {
    async acquire(kind: string) {
      const started = Date.now();
      for (;;) {
        const wait = await db.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;
          const recent = await tx.dropshippingBdApiCall.findMany({ where: { at: { gte: new Date(Date.now() - WINDOW_MS) } }, select: { at: true } });
          const ms = waitBeforeNextCall(recent.map((row) => row.at), Date.now());
          if (ms === 0) {
            await tx.dropshippingBdApiCall.create({ data: { kind: kind.slice(0, 60) } });
            await tx.dropshippingBdApiCall.deleteMany({ where: { at: { lt: new Date(Date.now() - 10 * WINDOW_MS) } } });
          }
          return ms;
        });
        if (wait === 0) return;
        if (Date.now() - started + wait > maxWait) throw new DsbdBusyError(Math.ceil(wait / 1000));
        await sleep(wait);
      }
    }
  };
}

/** In-memory limiter with the same rule (tests). */
export function createMemoryLimiter(clock: () => number = Date.now, maxWaitMs = 0): DsbdLimiter & { calls: number[] } {
  const calls: number[] = [];
  return {
    calls,
    async acquire() {
      const wait = waitBeforeNextCall(calls.map((at) => new Date(at)), clock());
      if (wait > maxWaitMs) throw new DsbdBusyError(Math.ceil(wait / 1000));
      calls.push(clock());
    }
  };
}
