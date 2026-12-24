import test from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import { REMINDER_MAX_ATTEMPTS, reminderCycle, runEmailReminders } from "@/lib/email-reminders";
import { MarketingDeliveryError } from "@/lib/marketing-resend";
import { createTranslator } from "@/lib/i18n/translate";

process.env.AUTH_SECRET ??= "test-secret-for-reminder-runner-0123456789";

const CYCLE_MS = 3 * 86_400_000;
const NOW = new Date(Math.floor(Date.UTC(2026, 11, 23) / CYCLE_MS) * CYCLE_MS + 3_600_000);

/* ---------- a small in-memory stand-in for the Prisma calls the runner makes ---------- */
type Row = Record<string, unknown>;
function matchValue(value: unknown, cond: unknown): boolean {
  if (cond === null) return value === null || value === undefined;
  if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
  if (typeof cond !== "object") return value === cond;
  const c = cond as Record<string, unknown>;
  if ("in" in c) return (c.in as unknown[]).includes(value);
  if ("notIn" in c) return !(c.notIn as unknown[]).includes(value);
  if ("not" in c) return c.not === null ? value !== null && value !== undefined : value !== c.not;
  if ("lt" in c || "gt" in c || "gte" in c) {
    const v = value instanceof Date ? value.getTime() : Number(value);
    const n = (x: unknown) => (x instanceof Date ? x.getTime() : Number(x));
    return ("lt" in c ? v < n(c.lt) : true) && ("gt" in c ? v > n(c.gt) : true) && ("gte" in c ? v >= n(c.gte) : true);
  }
  if ("is" in c) return value !== null && value !== undefined && match(value as Row, c.is as Row);
  return match(value as Row, c as Row);
}
function match(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, cond]) => {
    if (key === "OR") return (cond as Row[]).some((part) => match(row, part));
    if (key === "none") return !(row as unknown as Row[]).some((item) => match(item, cond as Row));
    return matchValue(row[key], cond);
  });
}

function fakeDb(users: Row[], settings: { customerEnabled: boolean; vendorEnabled: boolean }) {
  const logs: Row[] = [];
  const clock = { now: NOW };
  let id = 0;
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const withLogs = (user: Row): Row => ({ ...user, emailReminderLogs: logs.filter((log) => log.userId === user.id) });
  const db = {
    siteSetting: { findUnique: async () => ({ value: JSON.stringify(settings) }) },
    product: { findMany: async () => [{ name: "Nakshi Kantha", slug: "nakshi", price: 1450 }] },
    user: {
      findMany: async ({ where, take }: { where: Row; take: number }) => { await tick(); return users.map(withLogs).filter((u) => match(u, where)).sort((a, b) => String(a.id).localeCompare(String(b.id))).slice(0, take); },
      count: async ({ where }: { where: Row }) => users.map(withLogs).filter((u) => match(u, where)).length
    },
    emailReminderLog: {
      upsert: async ({ where, create }: { where: { audience_userId_cycleKey: Row }; create: Row }) => {
        await tick();
        const key = where.audience_userId_cycleKey;
        const found = logs.find((log) => log.audience === key.audience && log.userId === key.userId && log.cycleKey === key.cycleKey);
        if (found) return found;
        const row = { id: `log${++id}`, attempts: 0, error: null, sentAt: null, createdAt: clock.now, updatedAt: clock.now, ...create };
        logs.push(row); return row;
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        // Synchronous check-and-set: the same atomicity a single SQL UPDATE gives.
        const hits = logs.filter((log) => match(log, where));
        for (const log of hits) apply(log, data);
        return { count: hits.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: Row }) => { const log = logs.find((row) => row.id === where.id)!; apply(log, data); return log; }
    }
  };
  function apply(log: Row, data: Row) {
    for (const [key, value] of Object.entries(data)) log[key] = value && typeof value === "object" && "increment" in (value as Row) ? Number(log[key]) + Number((value as Row).increment) : value;
    log.updatedAt = clock.now;
  }
  return { db: db as unknown as PrismaClient, logs, clock };
}

const customer = (n: number, extra: Row = {}): Row => ({ id: `u${String(n).padStart(5, "0")}`, name: `Customer ${n}`, firstName: null, email: `buyer${n}@gmail.com`, role: "CUSTOMER", isActive: true, deletedAt: null, isGuest: false, emailVerified: new Date(0), marketingEmailsEnabled: true, vendor: null, ...extra });
const vendorUser = (n: number): Row => ({ ...customer(n), id: `v${String(n).padStart(5, "0")}`, email: `seller${n}@gmail.com`, role: "VENDOR", vendor: { id: `store${n}`, name: `Store ${n}`, engagementEmailsEnabled: true, _count: { products: n % 3 } } });
const translate = async () => createTranslator("bn");
const base = { now: NOW, allowSend: true, idempotent: true, emailConfigured: true, translate, timeBudgetMs: 60_000 };

function recorder(fail?: (to: string, attempt: number) => Error | null) {
  const sent: string[] = []; const tries = new Map<string, number>(); const keys = new Set<string>();
  const send = async (message: { to: string; idempotencyKey: string; subject: string }) => {
    const attempt = (tries.get(message.to) ?? 0) + 1; tries.set(message.to, attempt);
    const error = fail?.(message.to, attempt); if (error) throw error;
    sent.push(message.to); keys.add(message.idempotencyKey); return "id";
  };
  return { send: send as never, sent, tries, keys };
}

test("2,000 customers and 500 vendors: everyone gets exactly one reminder per cycle", async () => {
  const users = [...Array.from({ length: 2000 }, (_, i) => customer(i)), ...Array.from({ length: 500 }, (_, i) => vendorUser(i))];
  const { db } = fakeDb(users, { customerEnabled: true, vendorEnabled: true });
  const mail = recorder();
  const result = await runEmailReminders(db, { ...base, send: mail.send, concurrency: 10 });
  assert.equal(result.customers.sent, 2000);
  assert.equal(result.vendors.sent, 500);
  assert.equal(result.finished, true);
  assert.equal(new Set(mail.sent).size, 2500);
  assert.equal(mail.sent.length, 2500);
  const again = await runEmailReminders(db, { ...base, send: mail.send });
  assert.equal(again.customers.sent + again.vendors.sent, 0, "a second run in the same cycle sends nothing");
  const nextCycle = await runEmailReminders(db, { ...base, now: new Date(NOW.getTime() + CYCLE_MS), send: mail.send, concurrency: 10 });
  assert.equal(nextCycle.customers.sent, 2000, "the next 3-day cycle sends again");
});

test("a run that stops early is continued by the next run, with no duplicates", async () => {
  const { db } = fakeDb(Array.from({ length: 1200 }, (_, i) => customer(i)), { customerEnabled: true, vendorEnabled: false });
  const mail = recorder();
  const first = await runEmailReminders(db, { ...base, send: mail.send, limit: 500 });
  assert.equal(first.customers.sent, 500);
  assert.equal(first.customers.remaining, 700);
  assert.equal(first.finished, false);
  const second = await runEmailReminders(db, { ...base, send: mail.send, limit: 500 });
  const third = await runEmailReminders(db, { ...base, send: mail.send, limit: 500 });
  assert.equal(second.customers.sent + third.customers.sent, 700);
  assert.equal(third.customers.remaining, 0);
  assert.equal(new Set(mail.sent).size, 1200);
  assert.equal(mail.sent.length, 1200);
});

test("overlapping runs never send the same reminder twice", async () => {
  const { db } = fakeDb(Array.from({ length: 800 }, (_, i) => customer(i)), { customerEnabled: true, vendorEnabled: false });
  const mail = recorder();
  await Promise.all([1, 2, 3].map(() => runEmailReminders(db, { ...base, send: mail.send, concurrency: 7, batchSize: 50 })));
  assert.equal(mail.sent.length, 800);
  assert.equal(new Set(mail.sent).size, 800);
});

test("failed sends wait 30 minutes, are retried with the same key and stop after 3 attempts", async () => {
  const { db, logs, clock } = fakeDb([customer(1), customer(2)], { customerEnabled: true, vendorEnabled: false });
  const mail = recorder((to, attempt) => to === "buyer1@gmail.com" && attempt < 2 ? new MarketingDeliveryError("rejected", "rejected") : to === "buyer2@gmail.com" ? new MarketingDeliveryError("rejected", "rejected") : null);
  await runEmailReminders(db, { ...base, send: mail.send });
  assert.deepEqual(mail.sent, []);
  await runEmailReminders(db, { ...base, send: mail.send });
  assert.equal(mail.tries.get("buyer1@gmail.com"), 1, "no immediate retry");
  for (let hour = 1; hour <= 5; hour++) { clock.now = new Date(NOW.getTime() + hour * 3_600_000); await runEmailReminders(db, { ...base, now: clock.now, send: mail.send }); }
  assert.deepEqual(mail.sent, ["buyer1@gmail.com"]);
  assert.equal(mail.tries.get("buyer2@gmail.com"), REMINDER_MAX_ATTEMPTS, "gives up after 3 attempts");
  assert.equal(logs.find((log) => log.userId === "u00002")!.status, "FAILED");
  assert.equal(mail.keys.size, 1);
});

test("interrupted jobs: retried once with Resend's idempotency, never resent over plain SMTP", async () => {
  for (const idempotent of [true, false]) {
    const { db, logs } = fakeDb([customer(1)], { customerEnabled: true, vendorEnabled: false });
    logs.push({ id: "stuck", audience: "CUSTOMER", userId: "u00001", cycleKey: reminderCycle(NOW), recipient: "buyer1@gmail.com", status: "SENDING", attempts: 1, error: null, sentAt: null, updatedAt: new Date(NOW.getTime() - 20 * 60_000) });
    const mail = recorder();
    const result = await runEmailReminders(db, { ...base, idempotent, send: mail.send });
    assert.equal(result.recovered, 1);
    assert.equal(mail.sent.length, idempotent ? 1 : 0);
    assert.equal(logs[0].status, idempotent ? "SENT" : "UNKNOWN");
    assert.equal(logs.length, 1, "still one row for this person and cycle");
  }
});

test("a send that is still in progress (not stale) is left alone", async () => {
  const { db, logs } = fakeDb([customer(1)], { customerEnabled: true, vendorEnabled: false });
  logs.push({ id: "busy", audience: "CUSTOMER", userId: "u00001", cycleKey: reminderCycle(NOW), recipient: "buyer1@gmail.com", status: "SENDING", attempts: 1, updatedAt: new Date(NOW.getTime() - 60_000) });
  const mail = recorder();
  await runEmailReminders(db, { ...base, send: mail.send });
  assert.equal(mail.sent.length, 0);
});

test("SMTP 'outcome unknown' errors are not retried (could duplicate)", async () => {
  const { db, logs, clock } = fakeDb([customer(1)], { customerEnabled: true, vendorEnabled: false });
  const mail = recorder(() => new MarketingDeliveryError("SMTP did not accept", "unknown"));
  await runEmailReminders(db, { ...base, idempotent: false, send: mail.send });
  for (let hour = 1; hour <= 3; hour++) { clock.now = new Date(NOW.getTime() + hour * 3_600_000); await runEmailReminders(db, { ...base, idempotent: false, now: clock.now, send: mail.send }); }
  assert.equal(mail.tries.get("buyer1@gmail.com"), 1);
  assert.equal(logs[0].status, "UNKNOWN");
});

test("unsubscribed, disabled, deleted, guest, unverified and test accounts get nothing", async () => {
  const users = [customer(1), customer(2, { marketingEmailsEnabled: false }), customer(3, { isActive: false }), customer(4, { deletedAt: new Date() }), customer(5, { isGuest: true }), customer(6, { emailVerified: null }), customer(7, { email: "test@example.com" }), customer(8, { role: "ADMIN" })];
  const { db } = fakeDb(users, { customerEnabled: true, vendorEnabled: true });
  const mail = recorder();
  const result = await runEmailReminders(db, { ...base, send: mail.send });
  assert.deepEqual(mail.sent, ["buyer1@gmail.com"]);
  assert.equal(result.customers.skipped, 1);
});

test("OFF by default and DRY RUN outside production", async () => {
  const off = fakeDb([customer(1)], { customerEnabled: false, vendorEnabled: false });
  const mail = recorder();
  assert.equal((await runEmailReminders(off.db, { ...base, send: mail.send })).status, "DISABLED");
  const dry = fakeDb([customer(1)], { customerEnabled: true, vendorEnabled: false });
  const result = await runEmailReminders(dry.db, { ...base, allowSend: false, send: mail.send });
  assert.equal(result.customers.dryRun, 1);
  assert.equal(mail.sent.length, 0);
});

test("without an email provider nobody is claimed (no wasted attempts)", async () => {
  const { db, logs } = fakeDb([customer(1)], { customerEnabled: true, vendorEnabled: false });
  const mail = recorder();
  const result = await runEmailReminders(db, { ...base, emailConfigured: false, send: mail.send });
  assert.equal(result.status, "EMAIL_NOT_CONFIGURED");
  assert.equal(logs.length, 0);
});
