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
  /^src\/lib\/dropbazar\//, /^src\/app\/admin\//, /^src\/app\/api\/admin\/dropbazar\//, /^src\/app\/api\/dropbazar\//, /^src\/app\/api\/cron\/dropbazar-sync\//,
  /^src\/components\/DropbazarAdmin\.tsx$/, /^src\/lib\/admin-catalog\.ts$/,
  // Admin-only navigation (labels and icons of the admin menu; never rendered for customers).
  /^src\/lib\/admin-nav\.ts$/, /^src\/components\/AdminNav(Menu|Icon)\.tsx$/,
  // Non-throwing order hooks only.
  /^src\/app\/api\/checkout\/route\.ts$/, /^src\/lib\/checkout-shipping\.ts$/, /^src\/app\/api\/stripe\/webhook\/route\.ts$/, /^src\/lib\/order-payment-completion\.ts$/,
  // Supplier payout safety (server only): no vendor payout for supplier products.
  /^src\/lib\/supplier-payout\.ts$/
];

test("concealment: only admin, machine and order-hook files import the DropBazar module", () => {
  const offenders = files.filter((file) => /from "@\/lib\/dropbazar\//.test(read(file)) && !ALLOWED.some((pattern) => pattern.test(file)));
  assert.deepEqual(offenders, []);
});

test("concealment: customer pages and components never read DropBazar tables or render its name", () => {
  const customer = files.filter((file) => !ALLOWED.some((pattern) => pattern.test(file)) && !/^src\/components\/PortalNavigation\.tsx$/.test(file) && !/^src\/lib\/i18n\//.test(file) && file !== "src/lib/cron-health.ts");
  const offenders = customer.filter((file) => /\bdropbazar(Link|Order|ProductLink|VariantLink|Settings|WebhookEvent)\b|drop\s*bazar/i.test(read(file)));
  assert.deepEqual(offenders, []);
});
