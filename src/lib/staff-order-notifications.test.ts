import test from "node:test";
import assert from "node:assert/strict";

/* In-memory stand-in for the Prisma calls staff order notifications make (set before the module loads). */
type Row = Record<string, unknown>;
const db = {
  users: [] as Row[], orders: [] as Row[], rows: [] as Row[], notifications: [] as Row[],
};
let seq = 0;
/** Like a PrismaPromise: does nothing until awaited, so $transaction can run steps in order and stop on failure. */
const lazy = <T,>(run: () => Promise<T>) => ({ then: (resolve: (value: T) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject) });
const unique = () => Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
const fake = {
  order: { findUnique: async ({ where }: { where: { id: string } }) => db.orders.find((order) => order.id === where.id) ?? null },
  user: {
    findMany: async ({ where }: { where: { role: { in: string[] } } }) => db.users.filter((user) => where.role.in.includes(String(user.role)) && user.isActive && !user.deletedAt && user.email),
    findUnique: async ({ where }: { where: { id: string } }) => db.users.find((user) => user.id === where.id) ?? null
  },
  staffOrderNotification: {
    findMany: async ({ where }: { where: Row }) => db.rows.filter((row) => (!where.orderId || row.orderId === where.orderId) && (!where.status || (where.status as { in: string[] }).in.includes(String(row.status))) && (!where.attempts || Number(row.attempts) < (where.attempts as { lt: number }).lt)),
    create: ({ data }: { data: Row }) => lazy(async () => {
      if (db.rows.some((row) => row.orderId === data.orderId && row.userId === data.userId)) throw unique();
      const row = { id: `s${++seq}`, status: "PENDING", attempts: 0, ...data }; db.rows.push(row); return row;
    }),
    updateMany: async ({ where, data }: { where: { id: string; status: { in: string[] } }; data: Row }) => {
      const row = db.rows.find((entry) => entry.id === where.id && where.status.in.includes(String(entry.status)));
      if (!row) return { count: 0 };
      Object.assign(row, data, { attempts: Number(row.attempts) + 1 }); return { count: 1 };
    },
    update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(db.rows.find((row) => row.id === where.id)!, data)
  },
  notification: { create: ({ data }: { data: Row }) => lazy(async () => { db.notifications.push(data); return data; }) },
  // Array form: one transaction. Steps run in order; a failing step aborts the rest (no notice without its row).
  $transaction: async (steps: PromiseLike<unknown>[]) => { const out = []; for (const step of steps) out.push(await step); return out; }
};
(globalThis as unknown as { prisma: unknown }).prisma = fake;

const staff = (id: string, role: string, extra: Row = {}): Row => ({ id, role, email: `${id}@gramerbazaar.com`, isActive: true, deletedAt: null, ...extra });
const order = (id: string, extra: Row = {}): Row => ({ id, orderNumber: `GB-${id}`, createdAt: new Date("2026-12-22T10:00:00Z"), status: "PENDING", paymentStatus: "PENDING", paymentMethod: "CASH_ON_DELIVERY", items: [{ productName: "Nakshi Kantha", quantity: 2, vendor: { name: "Dhaka Crafts" } }], shipments: [], ...extra });

function reset() {
  db.users = [staff("master", "ADMIN"), staff("sub1", "SUB_ADMIN"), staff("sub2", "SUB_ADMIN"), staff("suspended", "SUB_ADMIN", { isActive: false }), staff("deleted", "SUB_ADMIN", { deletedAt: new Date() }), staff("buyer", "CUSTOMER"), staff("seller", "VENDOR")];
  db.orders = []; db.rows = []; db.notifications = [];
}

test("COD order: Master Admin and every active Sub-Admin get one dashboard notice and one email", async () => {
  reset();
  const { notifyStaffOfOrder, staffOrderEmailSender } = await import("@/lib/staff-order-notifications");
  const emails: Array<{ to: string; order: Row }> = [];
  staffOrderEmailSender.send = async (to, value) => { emails.push({ to, order: value as unknown as Row }); };
  db.orders.push(order("o1"));
  const result = await notifyStaffOfOrder("o1");
  assert.equal(result.queued, 3);
  assert.deepEqual(emails.map((email) => email.to).sort(), ["master@gramerbazaar.com", "sub1@gramerbazaar.com", "sub2@gramerbazaar.com"]);
  assert.equal(db.notifications.length, 3);
  assert.match(String(db.notifications[0].message), /GB-o1 · Dhaka Crafts: Nakshi Kantha × 2\. Cash on Delivery/);
  // Called again (checkout + webhook + cron): nothing new.
  await notifyStaffOfOrder("o1");
  await notifyStaffOfOrder("o1");
  assert.equal(db.notifications.length, 3);
  assert.equal(emails.length, 3);
});

test("concurrent calls for the same order still notify each staff member once", async () => {
  reset();
  const { notifyStaffOfOrder, staffOrderEmailSender } = await import("@/lib/staff-order-notifications");
  let sent = 0; staffOrderEmailSender.send = async () => { sent += 1; };
  db.orders.push(order("o2"));
  await Promise.all([notifyStaffOfOrder("o2"), notifyStaffOfOrder("o2"), notifyStaffOfOrder("o2")]);
  assert.equal(db.notifications.length, 3);
  assert.equal(sent, 3);
});

test("no notifications for unpaid online, failed, cancelled or refunded orders", async () => {
  reset();
  const { notifyStaffOfOrder } = await import("@/lib/staff-order-notifications");
  db.orders.push(order("card", { paymentMethod: "CARD" }), order("failed", { paymentMethod: "CARD", paymentStatus: "FAILED" }), order("cancelled", { status: "CANCELLED" }), order("refunded", { paymentStatus: "REFUNDED", status: "REFUNDED" }));
  for (const id of ["card", "failed", "cancelled", "refunded"]) assert.equal((await notifyStaffOfOrder(id)).queued, 0, id);
  assert.equal(db.notifications.length, 0);
});

test("paid online order notifies staff; a failed email is retried later and stops after 5 attempts", async () => {
  reset();
  const { notifyStaffOfOrder, processStaffOrderNotifications, staffOrderEmailSender, STAFF_ORDER_EMAIL_MAX_ATTEMPTS } = await import("@/lib/staff-order-notifications");
  let calls = 0;
  staffOrderEmailSender.send = async (to) => { calls += 1; if (to.startsWith("sub2")) throw new Error("SMTP down"); };
  db.orders.push(order("paid", { paymentMethod: "CARD", paymentStatus: "PAID", status: "PAID" }));
  const first = await notifyStaffOfOrder("paid");
  assert.equal(first.sent, 2);
  assert.equal(first.failed, 1);
  for (let i = 0; i < 10; i++) await processStaffOrderNotifications();
  const failedRow = db.rows.find((row) => row.userId === "sub2")!;
  assert.equal(failedRow.attempts, STAFF_ORDER_EMAIL_MAX_ATTEMPTS);
  assert.equal(failedRow.status, "FAILED");
  assert.equal(calls, 2 + STAFF_ORDER_EMAIL_MAX_ATTEMPTS);
  assert.equal(db.notifications.length, 3, "dashboard notices are not repeated by retries");
});

test("an order cancelled before the email goes out is skipped, not emailed", async () => {
  reset();
  const { notifyStaffOfOrder, processStaffOrderNotifications, staffOrderEmailSender } = await import("@/lib/staff-order-notifications");
  let calls = 0; staffOrderEmailSender.send = async () => { calls += 1; throw new Error("SMTP down"); };
  db.orders.push(order("o3"));
  await notifyStaffOfOrder("o3");
  db.orders[0].status = "CANCELLED";
  staffOrderEmailSender.send = async () => { calls += 1; };
  await processStaffOrderNotifications();
  assert.equal(calls, 3);
  assert.ok(db.rows.every((row) => row.status === "SKIPPED"));
});
