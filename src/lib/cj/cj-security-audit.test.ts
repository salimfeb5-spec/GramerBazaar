/**
 * Static security audit of the CJ integration (runs on every test run):
 *  1. Customer concealment — no storefront/customer code imports the CJ module or reads CJ tables.
 *  2. Every admin CJ route checks the ADMIN role (guardCjAdmin); mutations get CSRF/rate limits.
 *  3. Machine routes are authenticated (webhook signature, cron secret).
 *  4. Exactly one code path can spend CJ wallet money (payBalance), and only from the admin order route.
 *  5. Payment code changes are limited to the payout guard + one non-throwing hook.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) { if (name !== "node_modules" && !name.startsWith(".")) walk(full, out); }
    else if (/\.(ts|tsx)$/.test(name)) out.push(path.relative(root, full).replaceAll(path.sep, "/"));
  }
  return out;
}
const files = walk(path.join(root, "src")).filter((file) => !/\.test\.tsx?$/.test(file));
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const CJ_ALLOWED = [
  /^src\/lib\/cj\//,
  // DropBazar BD reuses the CJ shipment/tracking helpers (machine code, never customer-facing).
  /^src\/lib\/dropbazar\//,
  // Dropshipping.com.bd reuses the same shipment/tracking helpers (admin route, cron and its own module).
  /^src\/lib\/dropshipping-bd\//, /^src\/app\/api\/admin\/dropshipping-bd\//, /^src\/app\/api\/cron\/dropshipping-bd-sync\//,
  /^src\/app\/admin\/cj\//,
  /^src\/app\/api\/admin\/cj\//,
  // Admin → Products: product transfer checks which stores CJ orders are sent for (admin only).
  /^src\/app\/admin\/catalog\//, /^src\/app\/api\/admin\/catalog\/route\.ts$/,
  /^src\/app\/api\/cj\/webhook\/route\.ts$/,
  /^src\/app\/api\/cron\/cj-sync\/route\.ts$/,
  /^src\/components\/Cj[A-Za-z]+\.tsx$/,
  // Payment touch points: payout guard + the non-throwing post-payment hook only.
  /^src\/app\/api\/stripe\/webhook\/route\.ts$/,
  // Cash-on-delivery checkout: the non-throwing supplier-order hook only.
  /^src\/app\/api\/checkout\/route\.ts$/,
  /^src\/lib\/order-payment-completion\.ts$/,
  /^src\/lib\/payout-management\.ts$/
];

test("concealment: only admin, machine and payment-hook files import the CJ module", () => {
  const offenders = files.filter((file) => /from "@\/lib\/cj\//.test(read(file)) && !CJ_ALLOWED.some((pattern) => pattern.test(file)));
  assert.deepEqual(offenders, []);
});

test("concealment: no customer-facing code reads CJ tables or relations", () => {
  const adminOnly = [/^src\/lib\/cj\//, /^src\/lib\/admin-catalog\.ts$/, /^src\/app\/admin\//, /^src\/app\/api\/admin\//, /^src\/app\/api\/cj\//, /^src\/app\/api\/cron\/cj-sync\//, /^src\/components\/Cj/];
  const offenders = files.filter((file) => !adminOnly.some((pattern) => pattern.test(file)) && /\bcj(Link|Order|VariantLink|ProductLink|Job|Log|Connection|WebhookEvent)\b/.test(read(file)));
  assert.deepEqual(offenders, []);
});

test("concealment: customer pages never render CJ wording", () => {
  const customer = files.filter((file) => /^src\/(app|components)\//.test(file) && !/^src\/app\/(admin|api)\//.test(file) && !/^src\/components\/Cj/.test(file) && /\.tsx$/.test(file));
  const offenders = customer.filter((file) => /cjdropshipping|CJ Dropshipping|CJPacket/i.test(read(file)));
  assert.deepEqual(offenders, []);
  // The admin menu (src/lib/admin-nav.ts) names CJ only as an admin page; the vendor menu never does.
  assert.match(read("src/lib/admin-nav.ts"), /\{ href: "\/admin\/cj", label: "CJ Shipping"/);
  const nav = read("src/components/PortalNavigation.tsx");
  assert.doesNotMatch(nav.slice(nav.indexOf("const vendorRoutes"), nav.indexOf("];", nav.indexOf("const vendorRoutes"))), /cj/i);
});

test("admin CJ routes require the ADMIN role; mutations are CSRF/rate-limited", () => {
  const routes = files.filter((file) => /^src\/app\/api\/admin\/cj\/.*route\.ts$/.test(file));
  assert.ok(routes.length >= 14, `found ${routes.length} admin CJ routes`);
  for (const file of routes) {
    const source = read(file);
    for (const method of source.matchAll(/export async function (GET|POST|PATCH|DELETE|PUT)\(/g)) {
      const body = source.slice(method.index!, method.index! + 600);
      assert.match(body, /guardCjAdmin\(request, "[a-z-]+"(, \{[^}]*\})?\)/, `${file} ${method[1]} must call guardCjAdmin`);
      if (method[1] !== "GET") assert.doesNotMatch(body, /mutation: false/, `${file} ${method[1]} must keep CSRF protection`);
    }
  }
  const pages = files.filter((file) => /^src\/app\/admin\/cj\/.*page\.tsx$/.test(file));
  for (const file of pages) assert.match(read(file), /await requireAdmin\(\)/, `${file} must call requireAdmin`);
});

test("machine routes authenticate: CJ webhook signature, cron secret", () => {
  assert.match(read("src/app/api/cj/webhook/route.ts"), /handleCjWebhook\(/);
  assert.match(read("src/lib/cj/webhook.ts"), /timingSafeEqual/);
  const cron = read("src/app/api/cron/cj-sync/route.ts");
  assert.match(cron, /CRON_SECRET/);
  assert.match(cron, /timingSafeEqual/);
});

test("money: only payCjOrder calls CJ payment endpoints, single attempt, reachable only from the admin order route", () => {
  const payers = files.filter((file) => !file.includes("/testing/") && /\/shopping\/pay\/payBalance/.test(read(file)));
  assert.deepEqual(payers, ["src/lib/cj/orders.ts"]);
  const orders = read("src/lib/cj/orders.ts");
  for (const call of orders.matchAll(/"\/shopping\/pay\/payBalance(V2)?", \{[^\n]*/g)) assert.match(call[0], /attempts: 1/, call[0]);
  const users = files.filter((file) => /\bpayCjOrder\b/.test(read(file)) && file !== "src/lib/cj/orders.ts");
  assert.deepEqual(users, ["src/app/api/admin/cj/orders/[id]/route.ts"]);
  assert.doesNotMatch(read("src/lib/cj/jobs.ts") + read("src/lib/cj/runtime.ts"), /payCjOrder|payBalance/, "no background job can pay");
});

test("payment code: CJ hook is the last step and never throws; payout queries exclude the Official Store", () => {
  for (const file of ["src/app/api/stripe/webhook/route.ts", "src/lib/order-payment-completion.ts"]) {
    const source = read(file);
    assert.equal((source.match(/onOrderPaidForCj\(/g) ?? []).length, 1, file);
    assert.match(source, /vendorId: \{ not: null, notIn: await noPayoutVendorIds\(\) \}, vendorEarnings: \{ gt: 0 \}/, file);
  }
  assert.match(read("src/lib/payout-management.ts"), /notIn: await noPayoutVendorIds\(\)/);
  const runtime = read("src/lib/cj/runtime.ts");
  const hook = runtime.slice(runtime.indexOf("export async function onOrderPaidForCj"), runtime.indexOf("export async function runCjScheduledSync"));
  assert.match(hook, /try \{[\s\S]*\} catch/);
});
