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
  /^src\/lib\/dropshipping-bd\//, /^src\/app\/admin\/dropshipping-bd\//, /^src\/app\/api\/admin\/dropshipping-bd\//, /^src\/app\/api\/cron\/dropshipping-bd-sync\//,
  /^src\/components\/DropshippingBdAdmin\.tsx$/, /^src\/lib\/admin-catalog\.ts$/,
  /^src\/lib\/admin-nav\.ts$/, /^src\/components\/AdminNav(Menu|Icon)\.tsx$/,
  // Admin → Products shows the supplier cost and suggested price of Dropshipping.com.bd products.
  /^src\/app\/admin\/catalog\//, /^src\/app\/admin\/products\/page\.tsx$/,
  // Supplier payout safety (server only): cost snapshot at checkout, no vendor payout for supplier products.
  /^src\/lib\/supplier-payout\.ts$/, /^src\/app\/api\/checkout\/route\.ts$/, /^src\/lib\/order-payment-completion\.ts$/, /^src\/app\/admin\/analytics\//, /^src\/app\/admin\/cod-settlements\//
];

test("concealment: only the integration's own admin, API and cron files import the Dropshipping.com.bd module", () => {
  const offenders = files.filter((file) => /from "@\/lib\/dropshipping-bd\//.test(read(file)) && !ALLOWED.some((pattern) => pattern.test(file)));
  assert.deepEqual(offenders, []);
});

test("concealment: customer pages and components never read its tables or show the supplier's name", () => {
  const customer = files.filter((file) => !ALLOWED.some((pattern) => pattern.test(file)) && !/^src\/lib\/i18n\//.test(file) && file !== "src/lib/cron-health.ts");
  const offenders = customer.filter((file) => /\bdropshippingBd[A-Z]\w*|dropshipping\.com\.bd|mohasagor|মহাসাগর/i.test(read(file)));
  assert.deepEqual(offenders, []);
});

test("security: credentials are read on the server only, never in client code or responses", () => {
  const client = files.filter((file) => /^["']use client["']/m.test(read(file)));
  const leaking = client.filter((file) => /DROPSHIPPING_BD_(API_KEY|SECRET_KEY|RESELLER_ID)/.test(read(file)) && !/DropshippingBdAdmin\.tsx$/.test(file));
  assert.deepEqual(leaking, []);
  assert.doesNotMatch(read("src/components/DropshippingBdAdmin.tsx"), /process\.env/);
  // Status responses give booleans only.
  assert.match(read("src/lib/dropshipping-bd/client.ts"), /apiKey: Boolean\(credentials\.apiKey\)/);
  assert.doesNotMatch(read("src/app/api/admin/dropshipping-bd/route.ts"), /dsbdCredentials\(/);
});

test("security: every admin route checks the admin role, and only imports are open to Sub-Admins", () => {
  const route = read("src/app/api/admin/dropshipping-bd/route.ts");
  assert.match(route, /guardDsbd\(request, "read", \{ mutation: false \}\)/);
  assert.match(route, /guardDsbd\(request, "action"/);
  assert.match(route, /const SUB_ADMIN_ACTIONS = new Set\(\["import"\]\)/);
  assert.match(read("src/app/api/admin/dropshipping-bd/products/route.ts"), /guardDsbd\(request, "browse"/);
  assert.match(read("src/app/api/cron/dropshipping-bd-sync/route.ts"), /timingSafeEqual/);
  assert.match(read("src/lib/dropshipping-bd/runtime.ts"), /isAdminRole\(session\.user\.role\)/);
});

test("safety: orders are never sent by the scheduled sync", () => {
  for (const file of ["src/app/api/cron/dropshipping-bd-sync/route.ts", "src/lib/dropshipping-bd/sync.ts"]) assert.doesNotMatch(read(file), /sendDsbdOrder|order\/store/);
});

test("separation: DropBazar BD files do not use the new module and the new module does not use DropBazar", () => {
  for (const file of files.filter((entry) => /dropbazar/i.test(entry))) assert.doesNotMatch(read(file), /dropshipping-bd|dropshippingBd/, file);
  for (const file of files.filter((entry) => /^src\/lib\/dropshipping-bd\//.test(entry))) assert.doesNotMatch(read(file), /@\/lib\/dropbazar\//, file);
});

test("pricing display: Admin → Products uses the supplier cost from the link, never the selling price", () => {
  const page = read("src/app/admin/catalog/page.tsx");
  assert.match(page, /dropshippingBdLink: \{ select: \{ costPrice: true, suggestedPrice: true, priceLocked: true \} \}/);
  assert.match(page, /product\.dropshippingBdLink \? product\.dropshippingBdLink\.costPrice/);
  assert.match(page, /source === "vendor" \? \{ dropbazarLink: \{ is: null \}, dropshippingBdLink: \{ is: null \}, resellapiLink: \{ is: null \}/);
  assert.match(read("src/lib/admin-catalog.ts"), /CatalogPriceError\(`The supplier requires at least/);
});
