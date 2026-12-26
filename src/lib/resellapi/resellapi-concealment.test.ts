import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : [path.relative(root, full).split(path.sep).join("/")];
});
const files = walk(path.join(root, "src")).filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const ALLOWED = [
  /^src\/lib\/resellapi\//, /^src\/app\/admin\/resellapi\//, /^src\/app\/api\/admin\/resellapi\//, /^src\/app\/api\/cron\/resellapi-sync\//,
  /^src\/components\/ResellapiAdmin\.tsx$/, /^src\/lib\/admin-catalog\.ts$/,
  /^src\/lib\/admin-nav\.ts$/, /^src\/components\/AdminNav(Menu|Icon)\.tsx$/,
  /^src\/app\/admin\/catalog\//, /^src\/app\/admin\/products\/page\.tsx$/,
  // Supplier payout safety (server only).
  /^src\/lib\/supplier-payout\.ts$/, /^src\/app\/api\/checkout\/route\.ts$/, /^src\/app\/admin\/analytics\//
];

test("concealment: only the integration's own admin, API and cron files import the ResellAPI module", () => {
  const offenders = files.filter((file) => /from "@\/lib\/resellapi\//.test(read(file)) && !ALLOWED.some((pattern) => pattern.test(file)));
  assert.deepEqual(offenders, []);
});

test("concealment: customer pages and components never read its tables or show its name or sources", () => {
  const customer = files.filter((file) => !ALLOWED.some((pattern) => pattern.test(file)) && !/^src\/lib\/i18n\//.test(file) && file !== "src/lib/cron-health.ts");
  const offenders = customer.filter((file) => /\bresellapi[A-Z]\w*|resell\s*api|resellkori|easydrop/i.test(read(file)));
  assert.deepEqual(offenders, []);
});

test("security: the API key is read on the server only", () => {
  const client = files.filter((file) => /^["']use client["']/m.test(read(file)));
  assert.deepEqual(client.filter((file) => /RESELLAPI_API_KEY|X-API-Key/.test(read(file))), []);
  assert.doesNotMatch(read("src/components/ResellapiAdmin.tsx"), /process\.env/);
  const keyReaders = files.filter((file) => /RESELLAPI_API_KEY\b(?!`| \(| is not| in Vercel|\(Sensitive|<)/.test(read(file)) && /process\.env|env\.RESELLAPI_API_KEY/.test(read(file)));
  assert.deepEqual(keyReaders, ["src/lib/resellapi/client.ts"]);
  // No key-shaped literal anywhere in the source.
  assert.deepEqual(files.filter((file) => /dsh_[A-Za-z0-9]{12,}/.test(read(file))), []);
  // Status responses give a boolean only.
  assert.match(read("src/app/api/admin/resellapi/route.ts"), /configured: raConfigured\(\)/);
});

test("security: every route checks the admin role; Sub-Admins may only search and import", () => {
  const route = read("src/app/api/admin/resellapi/route.ts");
  assert.match(route, /guardRa\(request, "read", \{ mutation: false \}\)/);
  assert.match(route, /guardRa\(request, "action"/);
  assert.match(route, /const SUB_ADMIN_ACTIONS = new Set\(\["import", "search"\]\)/);
  assert.match(read("src/app/api/admin/resellapi/products/route.ts"), /guardRa\(request, "browse"/);
  assert.match(read("src/app/api/cron/resellapi-sync/route.ts"), /timingSafeEqual/);
  assert.match(read("src/lib/resellapi/runtime.ts"), /isAdminRole\(session\.user\.role\)/);
});

test("safety: read-only API — GET only, no order endpoint, products never deleted by the sync", () => {
  const client = read("src/lib/resellapi/client.ts");
  assert.match(client, /method: "GET"/);
  assert.doesNotMatch(client, /method: "(POST|PUT|PATCH|DELETE)"/);
  for (const file of files.filter((entry) => /^src\/(lib|app\/api)\/.*resellapi/i.test(entry))) assert.doesNotMatch(read(file), /\/orders?\b["'`/]|createOrder|sendOrder/, file);
  for (const file of ["src/lib/resellapi/sync.ts", "src/app/api/cron/resellapi-sync/route.ts"]) {
    assert.doesNotMatch(read(file), /product\.delete|\.deleteMany\(|deletedAt/);
    assert.doesNotMatch(read(file), /vendorId:/);
  }
  assert.match(read("src/app/admin/resellapi/page.tsx"), /Manual Supplier Fulfillment Required/);
});

test("payout safety: ResellAPI products are supplier products (owned stores, no vendor payout)", () => {
  const payout = read("src/lib/supplier-payout.ts");
  assert.match(payout, /resellapiLink: \{ is: null \}/);
  assert.match(payout, /source: "RESELLAPI"/);
  assert.match(read("src/lib/resellapi/import.ts"), /assertSupplierStore/);
  assert.match(read("src/app/api/admin/resellapi/route.ts"), /where: SUPPLIER_STORE_WHERE/);
  assert.match(read("src/app/api/checkout/route.ts"), /resellapiLink: \{ select: \{ costPrice: true/);
  assert.match(read("src/lib/admin-catalog.ts"), /product\.resellapiLink\) && !target\.isMarketplaceOwned/);
});

test("separation: other supplier integrations do not use the ResellAPI module and vice versa", () => {
  for (const file of files.filter((entry) => /dropbazar|dropshipping-bd|\/cj\//i.test(entry))) assert.doesNotMatch(read(file), /resellapi/i, file);
  for (const file of files.filter((entry) => /resellapi/i.test(entry))) assert.doesNotMatch(read(file), /@\/lib\/(dropbazar|dropshipping-bd|cj)\//, file);
});
