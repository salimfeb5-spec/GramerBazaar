/**
 * Shared rate limiter for ResellAPI (separate from the other suppliers). ResellAPI says the API is rate
 * limited but publishes no number, so GramerBazaar stays conservative: RESELLAPI_CALLS_PER_MINUTE
 * (default 20) across admin clicks and the scheduled sync, via one Postgres advisory lock and a call log.
 */
import type { PrismaClient } from "@prisma/client";
import type { RaLimiter } from "@/lib/resellapi/client";

export const RA_CALLS_PER_MINUTE = (() => { const value = Number(process.env.RESELLAPI_CALLS_PER_MINUTE); return Number.isInteger(value) && value >= 1 && value <= 120 ? value : 20; })();
const WINDOW_MS = 60_000;
const LOCK_KEY = 74_115_094; // arbitrary constant, unique to this integration

export class RaBusyError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(`GramerBazaar limits ResellAPI requests per minute. Try again in about ${retryAfterSeconds} seconds.`);
    this.name = "RaBusyError";
  }
}

/** Milliseconds to wait before the next call is allowed (0 = now). Pure. */
export function waitBeforeNextCall(recent: Date[], now: number, limit = RA_CALLS_PER_MINUTE) {
  const inWindow = recent.map((at) => at.getTime()).filter((at) => now - at < WINDOW_MS).sort((a, b) => a - b);
  if (inWindow.length < limit) return 0;
  return inWindow[inWindow.length - limit] + WINDOW_MS - now + 250;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * maxWaitMs: how long a caller may wait for a free slot (admin clicks: a few seconds; scheduled sync: up to a minute).
 * Beyond that a RaBusyError tells the admin when to try again.
 */
export function createDbLimiter(db: PrismaClient, options: { maxWaitMs?: number } = {}): RaLimiter {
  const maxWait = options.maxWaitMs ?? 8_000;
  return {
    async acquire(kind: string) {
      const started = Date.now();
      for (;;) {
        const wait = await db.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;
          const recent = await tx.resellapiApiCall.findMany({ where: { at: { gte: new Date(Date.now() - WINDOW_MS) } }, select: { at: true } });
          const ms = waitBeforeNextCall(recent.map((row) => row.at), Date.now());
          if (ms === 0) {
            await tx.resellapiApiCall.create({ data: { kind: kind.slice(0, 60) } });
            await tx.resellapiApiCall.deleteMany({ where: { at: { lt: new Date(Date.now() - 10 * WINDOW_MS) } } });
          }
          return ms;
        });
        if (wait === 0) return;
        if (Date.now() - started + wait > maxWait) throw new RaBusyError(Math.ceil(wait / 1000));
        await sleep(wait);
      }
    }
  };
}

/** In-memory limiter with the same rule (tests). */
export function createMemoryLimiter(clock: () => number = Date.now, maxWaitMs = 0): RaLimiter & { calls: number[] } {
  const calls: number[] = [];
  return {
    calls,
    async acquire() {
      const wait = waitBeforeNextCall(calls.map((at) => new Date(at)), clock());
      if (wait > maxWaitMs) throw new RaBusyError(Math.ceil(wait / 1000));
      calls.push(clock());
    }
  };
}
