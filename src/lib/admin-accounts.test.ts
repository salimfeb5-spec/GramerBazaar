import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const origin = "https://shop.example.test";

function unzip(buffer: Buffer) {
  const files = new Map<string, string>();
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString();
    const start = offset + 30 + nameLength + extraLength;
    const data = buffer.subarray(start, start + size);
    files.set(name, (method === 8 ? inflateRawSync(data) : data).toString("utf8"));
    offset = start + size;
  }
  return files;
}

test("tabular export", async () => {
  const { toCsv, toXlsx } = await import("@/lib/tabular-export");
  const csv = toCsv(["A", "B"], [["=SUM(1)", 'say "hi", ok'], ["x", 5]]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("'=SUM(1)"));
  assert.ok(csv.includes('"say ""hi"", ok"'));
  const xlsx = toXlsx("Customers", ["Name", "Note"], [["A & B <c>", "=cmd"], ["z", 7]]);
  assert.equal(xlsx.subarray(0, 2).toString(), "PK");
  const files = unzip(xlsx);
  assert.ok(files.has("[Content_Types].xml"));
  assert.ok(files.has("xl/workbook.xml"));
  const sheet = [...files.entries()].find(([name]) => name.startsWith("xl/worksheets/"))?.[1] ?? "";
  assert.ok(sheet.includes("Name") && sheet.includes("A &amp; B &lt;c&gt;"));
  assert.ok(sheet.includes("<v>7</v>"));
  assert.ok(!sheet.includes("<f>"));
});

test("admin account database, export, delete and soft delete", async (t) => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  const keys = ["DATABASE_URL", "NEXTAUTH_URL"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  let disconnect: (() => Promise<void>) | undefined;
  try {
    const dirs = (await readdir("prisma/migrations", { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    for (const dir of dirs) await db.exec(await readFile(`prisma/migrations/${dir}/migration.sql`, "utf8"));
    await server.start();
    process.env.DATABASE_URL = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1`;
    process.env.NEXTAUTH_URL = origin;
    const { prisma } = await import("@/lib/prisma");
    disconnect = () => prisma.$disconnect();
    const { socialAdminDeps } = await import("@/lib/social-admin-api");
    const lib = await import("@/lib/admin-accounts");
    const { parseAccountQuery } = await import("@/lib/admin-accounts-query");
    const exportRoute = await import("../app/api/admin/database/[kind]/export/route");
    const accountRoute = await import("../app/api/admin/database/accounts/[userId]/route");

    type Session = { user: { id: string; role: string } } | null;
    let session: Session = { user: { id: "admin", role: "ADMIN" } };
    socialAdminDeps.getSession = (async () => session) as unknown as typeof socialAdminDeps.getSession;

    await prisma.user.create({ data: { id: "admin", email: "admin@x.test", role: "ADMIN", name: "Admin" } });
    const customer = (id: string, extra: Record<string, unknown> = {}) => prisma.user.create({ data: { id, email: `${id}@x.test`, role: "CUSTOMER", firstName: id, lastName: "Buyer", phone: "555", ...extra } });
    await customer("cleanC");
    await customer("orderC", { addresses: { create: { recipientName: "O", addressLine: "1 Main", city: "Austin", state: "TX", postalCode: "73301", phone: "1", isDefault: true } } });
    await customer("formulaC", { firstName: "=HYPERLINK(1)" });
    const vendor = (id: string, approved = true) => prisma.user.create({ data: { id, email: `${id}@x.test`, role: "VENDOR", name: id, vendor: { create: { id: `v_${id}`, name: `Shop ${id}`, slug: `shop-${id}`, isApproved: approved, addressLine: "9 Elm", city: "Reno", state: "NV", postalCode: "89501" } } } });
    await vendor("cleanV");
    await vendor("payV");
    await vendor("campV");

    await t.test("list: search, filter, sort, pagination", async () => {
      const all = await lib.listAccounts(prisma, parseAccountQuery("customers", {}));
      assert.equal(all.total, 3);
      const search = await lib.listAccounts(prisma, parseAccountQuery("customers", { q: "austin" }));
      assert.deepEqual(search.rows.map((row) => row.id), ["orderC"]);
      const paged = await lib.listAccounts(prisma, parseAccountQuery("customers", { sort: "email", dir: "asc", pageSize: "5" }));
      assert.equal(paged.rows[0].id, "cleanC");
      const vendors = await lib.listAccounts(prisma, parseAccountQuery("vendors", {}));
      assert.equal(vendors.total, 3);
      assert.ok(vendors.rows.every((row) => row.city === "Reno"));
    });

    await t.test("customer and vendor export (csv + xlsx), admin only", async () => {
      const res = await exportRoute.GET(new Request(`${origin}/x?format=csv`), { params: Promise.resolve({ kind: "customers" }) });
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.ok(text.includes("Customer ID") && text.includes("cleanC@x.test"));
      assert.ok(text.includes("'=HYPERLINK(1)"));
      assert.ok(!text.includes("admin@x.test"));
      const vres = await exportRoute.GET(new Request(`${origin}/x?format=xlsx`), { params: Promise.resolve({ kind: "vendors" }) });
      assert.equal(vres.status, 200);
      assert.match(vres.headers.get("content-type") ?? "", /spreadsheetml/);
      const files = unzip(Buffer.from(await vres.arrayBuffer()));
      const sheet = [...files.entries()].find(([name]) => name.startsWith("xl/worksheets/"))?.[1] ?? "";
      assert.ok(sheet.includes("Shop cleanV") && sheet.includes("Reno"));
      assert.equal((await exportRoute.GET(new Request(`${origin}/x?format=pdf`), { params: Promise.resolve({ kind: "vendors" }) })).status, 400);
      assert.equal((await exportRoute.GET(new Request(`${origin}/x`), { params: Promise.resolve({ kind: "nope" }) })).status, 404);
      for (const who of [null, { user: { id: "cleanC", role: "CUSTOMER" } }] as Session[]) {
        session = who;
        assert.equal((await exportRoute.GET(new Request(`${origin}/x?format=csv`), { params: Promise.resolve({ kind: "customers" }) })).status, 403);
      }
      session = { user: { id: "admin", role: "ADMIN" } };
    });

    await t.test("route requires admin and same origin", async () => {
      const body = JSON.stringify({ action: "disable" });
      const ctx = { params: Promise.resolve({ userId: "cleanC" }) };
      const post = (headers: Record<string, string>) => accountRoute.POST(new Request(`${origin}/x`, { method: "POST", body, headers: { "Content-Type": "application/json", ...headers } }), ctx);
      assert.ok((await post({ origin: "https://evil.test" })).status >= 400);
      session = { user: { id: "cleanC", role: "CUSTOMER" } };
      assert.equal((await post({ origin })).status, 403);
      session = { user: { id: "admin", role: "ADMIN" } };
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: "cleanC" } })).isActive, true);
    });

    await t.test("disable / enable and self + admin protection", async () => {
      assert.equal((await lib.applyAccountAction(prisma, { actorId: "admin", targetId: "cleanC", action: "disable" })).ok, true);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: "cleanC" } })).isActive, false);
      assert.equal((await lib.applyAccountAction(prisma, { actorId: "admin", targetId: "cleanC", action: "enable" })).ok, true);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: "cleanC" } })).isActive, true);
      const self = await lib.applyAccountAction(prisma, { actorId: "admin", targetId: "admin", action: "soft_delete" });
      assert.equal(self.ok, false);
      await prisma.user.create({ data: { id: "admin2", email: "a2@x.test", role: "ADMIN" } });
      assert.equal((await lib.applyAccountAction(prisma, { actorId: "admin", targetId: "admin2", action: "hard_delete" })).ok, false);
      assert.ok(await prisma.user.findUnique({ where: { id: "admin2" } }));
    });

    await t.test("vendor soft delete hides shop and products, keeps records", async () => {
      const category = await prisma.category.create({ data: { name: "Cat", slug: "cat" } as never });
      await prisma.product.create({ data: { id: "p1", name: "P", slug: "p", description: "d", price: 10, image: "i", categoryId: category.id, vendorId: "v_cleanV", isActive: true, isApproved: true } });
      const res = await lib.applyAccountAction(prisma, { actorId: "admin", targetId: "cleanV", action: "soft_delete" });
      assert.equal(res.ok, true);
      const user = await prisma.user.findUniqueOrThrow({ where: { id: "cleanV" }, include: { vendor: true } });
      assert.equal(user.isActive, false);
      assert.ok(user.deletedAt);
      assert.equal(user.deletedById, "admin");
      assert.equal(user.vendor?.isApproved, false);
      assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: "p1" } })).isActive, false);
      const deleted = await lib.listAccounts(prisma, parseAccountQuery("vendors", { status: "DELETED" }));
      assert.deepEqual(deleted.rows.map((row) => row.id), ["cleanV"]);
      assert.equal((await lib.listAccounts(prisma, parseAccountQuery("vendors", {}))).total, 2);
      assert.equal((await lib.applyAccountAction(prisma, { actorId: "admin", targetId: "cleanV", action: "restore" })).ok, true);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: "cleanV" } })).deletedAt, null);
    });

    await t.test("hard delete blocked by linked records, allowed when clean", async () => {
      await prisma.order.create({ data: { id: "o1", orderNumber: "N1", userId: "orderC", status: "DELIVERED", subtotal: 1, shipping: 0, total: 1, recipientName: "n", phone: "1", addressLine: "a", city: "c", paymentMethod: "card" } });
      const report = await lib.inspectDeletion(prisma, "orderC");
      assert.equal(report?.canHardDelete, false);
      const blocked = await lib.applyAccountAction(prisma, { actorId: "admin", targetId: "orderC", action: "hard_delete" });
      assert.equal(blocked.ok, false);
      assert.ok(await prisma.user.findUnique({ where: { id: "orderC" } }));

      await prisma.socialCampaign.create({ data: { name: "C", utmCampaign: "c", createdById: "payV" } });
      assert.equal((await lib.inspectDeletion(prisma, "payV"))?.canHardDelete, false);
      assert.equal((await lib.applyAccountAction(prisma, { actorId: "admin", targetId: "payV", action: "hard_delete" })).ok, false);

      const clean = await lib.applyAccountAction(prisma, { actorId: "admin", targetId: "cleanC", action: "hard_delete" });
      assert.equal(clean.ok, true);
      assert.equal(await prisma.user.findUnique({ where: { id: "cleanC" } }), null);
      const audit = await prisma.adminAccountAudit.findMany({ where: { targetId: "cleanC", action: "HARD_DELETE" } });
      assert.equal(audit.length, 1);
    });

    await t.test("soft delete with active dependencies needs force", async () => {
      await prisma.order.update({ where: { id: "o1" }, data: { status: "PROCESSING" } });
      const first = await lib.applyAccountAction(prisma, { actorId: "admin", targetId: "orderC", action: "soft_delete" });
      assert.equal(first.ok, false);
      assert.equal(first.ok === false && first.status, 409);
      assert.equal((await lib.applyAccountAction(prisma, { actorId: "admin", targetId: "orderC", action: "soft_delete", force: true })).ok, true);
      const user = await prisma.user.findUniqueOrThrow({ where: { id: "orderC" } });
      assert.ok(user.deletedAt);
      assert.ok(await prisma.order.findUnique({ where: { id: "o1" } }));
    });

    await t.test("metrics, summary and metric sorting", async () => {
      await customer("spendC");
      const mk = (id: string, status: string, paymentStatus: string, total: number) => prisma.order.create({ data: { id, orderNumber: id, userId: "spendC", status, paymentStatus, subtotal: total, shipping: 0, total, recipientName: "n", phone: "1", addressLine: "a", city: "c", paymentMethod: "card" } as never });
      await mk("oa", "DELIVERED", "PAID", 30);
      await mk("ob", "PROCESSING", "PAID", 20);
      await mk("oc", "CANCELLED", "PAID", 100);
      await mk("od", "PENDING", "PENDING", 5);
      const item = (id: string, orderId: string, unit: number, qty: number) => prisma.orderItem.create({ data: { id, orderId, productId: "p1", productName: "P", unitPrice: unit, quantity: qty, vendorId: "v_payV" } });
      await item("ia", "oa", 10, 3);
      await item("ic", "oc", 100, 1);
      await prisma.vendorPayout.create({ data: { vendorId: "v_payV", orderId: "oa", amount: 12.5, status: "PENDING" } as never });
      await prisma.vendorPayout.create({ data: { vendorId: "v_payV", orderId: "ob", amount: 7, status: "TRANSFERRED" } as never });

      const customers = await lib.listAccounts(prisma, parseAccountQuery("customers", { sort: "amount", dir: "desc" }));
      assert.equal(customers.rows[0].id, "spendC");
      assert.equal(customers.rows[0].orders, 4);
      assert.equal(customers.rows[0].amount, 50);
      const vendors = await lib.listAccounts(prisma, parseAccountQuery("vendors", { sort: "payout", dir: "desc" }));
      const pay = vendors.rows[0];
      assert.equal(pay.id, "payV");
      assert.deepEqual([pay.orders, pay.amount, pay.payout, pay.products], [2, 30, 12.5, 0]);
      assert.equal(vendors.rows.find((row) => row.id === "cleanV")?.products, 1);
      const summary = await lib.accountSummary(prisma);
      assert.deepEqual(summary, { totalCustomers: 2, activeCustomers: 2, totalVendors: 3, activeVendors: 2, totalSales: 50, pendingPayouts: 12.5 });
    });

    await t.test("export: new columns, filtered vs all records", async () => {
      const ctx = (kind: string) => ({ params: Promise.resolve({ kind }) });
      const vendorCsv = await (await exportRoute.GET(new Request(`${origin}/x?format=csv`), ctx("vendors"))).text();
      assert.ok(vendorCsv.includes("Vendor ID") && vendorCsv.includes("Store Name") && vendorCsv.includes("Pending Payout") && vendorCsv.includes("12.5"));
      const customerCsv = await (await exportRoute.GET(new Request(`${origin}/x?format=csv`), ctx("customers"))).text();
      assert.ok(customerCsv.includes("Total Spending") && !customerCsv.includes("orderC@x.test"));
      const allRes = await exportRoute.GET(new Request(`${origin}/x?format=csv&scope=all&status=ACTIVE`), ctx("customers"));
      assert.match(allRes.headers.get("content-disposition") ?? "", /customers-all-/);
      assert.ok((await allRes.text()).includes("orderC@x.test"));
    });

  } finally {
    await disconnect?.();
    await server.stop();
    await db.close();
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
