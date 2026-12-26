/**
 * Cron health: every scheduled job records its last run (success or failure) and the last rejected
 * call (wrong or missing CRON_SECRET). /admin/payments-health shows the result so a silent cron is
 * noticed. Stored in SiteSetting as JSON under "cron.<job>". Writes never throw.
 */
import { prisma } from "@/lib/prisma";

export const CRON_JOBS = {
  "process-order-holds": {
    label: "Orders, payouts & PayPal reconciliation",
    covers: "payout holds and release, delivery/return windows, order emails, tracking sync, PayPal order/refund/dispute/payout reconciliation",
    critical: true
  },
  marketing: {
    label: "Marketing (cart emails & campaigns)",
    covers: "abandoned cart reminders (24 h / 7 d / 14 d) and scheduled email/push campaigns",
    critical: true
  },
  "merchant-feed": {
    label: "Google Merchant feed",
    covers: "Google Merchant product feed refresh",
    critical: false
  },
  social: {
    label: "Social Auto Post & publishing",
    covers: "Social Auto Post queue (approved / featured / best-selling products), scheduled posts and retries on Facebook, Instagram and X",
    critical: false
  },
  "review-requests": {
    label: "Review request emails",
    covers: "\"How was your purchase?\" emails 1 / 3 / 7 days after delivery",
    critical: false
  },
  "cj-sync": {
    label: "CJ Dropshipping sync",
    covers: "CJ order creation retries, order status & tracking, inventory and price sync, token refresh (never pays CJ)",
    critical: false
  },
  "dropbazar-sync": {
    label: "DropBazar BD sync",
    covers: "DropBazar order forwarding retries, order status & courier tracking, stock and price refresh, automatic product import",
    critical: false
  },
  "dropshipping-bd-sync": {
    label: "Dropshipping.com.bd sync",
    covers: "Dropshipping.com.bd order status & courier tracking (hourly), imported product stock and price (every 6 hours), catalog copy and delivery cities; never sends orders",
    critical: false
  },
  "resellapi-sync": {
    label: "ResellAPI sync",
    covers: "ResellAPI price & stock changes (hourly), imported product details (every 12 hours) and catalog copy (daily); product data only, never sends orders",
    critical: false
  },
  "vendor-engagement": {
    label: "Weekly vendor engagement emails",
    covers: "weekly \"keep your store active\" emails to vendors",
    critical: false
  },
  "email-reminders": {
    label: "Email reminders (every 3 days)",
    covers: "customer \"new products\" and vendor \"start selling\" reminders, sent hourly in batches until everyone due is reached",
    critical: false
  }
} as const;

export type CronJob = keyof typeof CRON_JOBS;

type CronState = {
  lastRunAt?: string;
  lastOk?: boolean;
  lastSuccessAt?: string;
  lastError?: string;
  lastDurationMs?: number;
  lastRejectedAt?: string;
};

const key = (job: CronJob) => `cron.${job}`;
/** Vercel daily crons may run any time within the scheduled hour; allow a margin. */
const STALE_AFTER_MS = 26 * 60 * 60 * 1000;

function parseState(value: string | undefined | null): CronState {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null ? parsed as CronState : {};
  } catch {
    return {};
  }
}

async function update(job: CronJob, patch: (state: CronState) => CronState) {
  try {
    const current = await prisma.siteSetting.findUnique({ where: { key: key(job) }, select: { value: true } });
    const value = JSON.stringify(patch(parseState(current?.value)));
    await prisma.siteSetting.upsert({ where: { key: key(job) }, update: { value }, create: { key: key(job), value } });
  } catch (error) {
    console.error("Cron health write failed.", { job, error });
  }
}

/** Call when a cron request is rejected (CRON_SECRET missing or wrong). */
export function recordCronRejected(job: CronJob) {
  return update(job, (state) => ({ ...state, lastRejectedAt: new Date().toISOString() }));
}

/** Call at the end of an authorized run. */
export function recordCronRun(job: CronJob, startedAt: number, error?: unknown) {
  const now = new Date().toISOString();
  return update(job, (state) => ({
    ...state,
    lastRunAt: now,
    lastOk: !error,
    lastDurationMs: Date.now() - startedAt,
    ...(error ? { lastError: (error instanceof Error ? error.message : String(error)).slice(0, 300) } : { lastSuccessAt: now, lastError: undefined })
  }));
}

export type CronHealth = { job: CronJob; label: string; critical: boolean; status: "ok" | "warn" | "fail"; detail: string };

/** Pure evaluation (unit-tested). */
export function evaluateCron(job: CronJob, state: CronState, secretSet: boolean, now = Date.now()): CronHealth {
  const meta = CRON_JOBS[job];
  const base = { job, label: meta.label, critical: meta.critical };
  const neverRanStatus = meta.critical ? "fail" : "warn";
  if (!secretSet) return { ...base, status: neverRanStatus, detail: `CRON_SECRET is not set — Vercel calls are rejected, so these never run: ${meta.covers}.` };
  const lastSuccess = state.lastSuccessAt ? Date.parse(state.lastSuccessAt) : NaN;
  const lastRejected = state.lastRejectedAt ? Date.parse(state.lastRejectedAt) : NaN;
  if (!Number.isNaN(lastRejected) && (Number.isNaN(lastSuccess) || lastRejected > lastSuccess)) {
    return { ...base, status: neverRanStatus, detail: `Last call was rejected (${state.lastRejectedAt}): CRON_SECRET in Vercel does not match, or it was added without redeploying. Redeploy after setting it.` };
  }
  if (Number.isNaN(lastSuccess)) {
    return { ...base, status: "warn", detail: `No successful run recorded yet. Vercel runs it daily (see vercel.json); to test now, run it manually (Vercel → Settings → Cron Jobs → Run). Covers: ${meta.covers}.` };
  }
  if (state.lastOk === false) {
    return { ...base, status: meta.critical ? "fail" : "warn", detail: `Last run failed at ${state.lastRunAt}: ${state.lastError ?? "unknown error"}. Last success ${state.lastSuccessAt}. Check Vercel → Logs for /api/cron/${job}.` };
  }
  if (now - lastSuccess > STALE_AFTER_MS) {
    return { ...base, status: meta.critical ? "fail" : "warn", detail: `Last success ${state.lastSuccessAt} — more than 26 hours ago. Check Vercel → Settings → Cron Jobs.` };
  }
  return { ...base, status: "ok", detail: `Last success ${state.lastSuccessAt}${state.lastDurationMs !== undefined ? ` (${Math.round(state.lastDurationMs / 1000)} s)` : ""}. Covers: ${meta.covers}.` };
}

export async function cronHealth(): Promise<CronHealth[]> {
  const jobs = Object.keys(CRON_JOBS) as CronJob[];
  const rows = await prisma.siteSetting.findMany({ where: { key: { in: jobs.map(key) } }, select: { key: true, value: true } });
  const secretSet = Boolean(process.env.CRON_SECRET);
  return jobs.map((job) => evaluateCron(job, parseState(rows.find((row) => row.key === key(job))?.value), secretSet));
}
