import test from "node:test";
import assert from "node:assert/strict";
import { isTestEmail, nextReminderCycleStart, parseEmailReminderSettings, reminderCycle, reminderSendingAllowed, CUSTOMER_REMINDER_SUBJECT, VENDOR_REMINDER_SUBJECT, customerReminderWhere, vendorReminderWhere } from "@/lib/email-reminders";
import { isOrderConfirmedForStaff, paymentStatusText } from "@/lib/staff-order-rules";
import { dimensionRows, dimensionSummary, packageDimensions, productDimensions, shippingWeight } from "@/lib/product-dimensions";
import { storeDetailsSchema } from "@/lib/admin-stores";
import { ADMIN_NAV_GROUPS } from "@/lib/admin-nav";

test("email reminders are OFF by default and bad settings fall back to OFF", () => {
  assert.deepEqual(parseEmailReminderSettings(null), { customerEnabled: false, vendorEnabled: false });
  assert.deepEqual(parseEmailReminderSettings("not json"), { customerEnabled: false, vendorEnabled: false });
  assert.deepEqual(parseEmailReminderSettings(JSON.stringify({ customerEnabled: true })), { customerEnabled: true, vendorEnabled: false });
});

test("reminder subjects are the requested Bengali lines", () => {
  assert.equal(CUSTOMER_REMINDER_SUBJECT, "GramerBazaar-এ নতুন পণ্য দেখুন!");
  assert.equal(VENDOR_REMINDER_SUBJECT, "GramerBazaar-এ আপনার ব্যবসা শুরু করুন!");
});

test("one reminder cycle lasts 3 days", () => {
  const start = new Date(Math.floor(Date.UTC(2026, 11, 22) / (3 * 86400000)) * 3 * 86400000);
  assert.equal(reminderCycle(start), reminderCycle(new Date(start.getTime() + 3 * 86400000 - 1)));
  assert.notEqual(reminderCycle(start), reminderCycle(new Date(start.getTime() + 3 * 86400000)));
  assert.equal(nextReminderCycleStart(start).getTime(), start.getTime() + 3 * 86400000);
});

test("real reminder emails only from production (or an explicit override)", () => {
  assert.equal(reminderSendingAllowed({ VERCEL_ENV: "preview" } as unknown as NodeJS.ProcessEnv), false);
  assert.equal(reminderSendingAllowed({} as unknown as NodeJS.ProcessEnv), false);
  assert.equal(reminderSendingAllowed({ VERCEL_ENV: "production" } as unknown as NodeJS.ProcessEnv), true);
  assert.equal(reminderSendingAllowed({ EMAIL_REMINDERS_ALLOW_SEND: "true" } as unknown as NodeJS.ProcessEnv), true);
});

test("test and placeholder addresses are skipped", () => {
  for (const email of ["a@example.com", "test@gmail.com", "test1@gmail.com", "rahim+test@gmail.com", "x@shop.test", "demo@gmail.com", "nobody"]) assert.equal(isTestEmail(email), true, email);
  for (const email of ["rahim@gmail.com", "testimony@gmail.com", "salim@gramerbazaar.com"]) assert.equal(isTestEmail(email), false, email);
});

test("reminders skip disabled, deleted, guest, unverified and unsubscribed accounts", () => {
  for (const where of [customerReminderWhere(), vendorReminderWhere()]) {
    assert.equal(where.isActive, true);
    assert.equal(where.deletedAt, null);
    assert.equal(where.isGuest, false);
    assert.deepEqual(where.emailVerified, { not: null });
    assert.equal(where.marketingEmailsEnabled, true);
  }
  assert.deepEqual(vendorReminderWhere().vendor, { is: { engagementEmailsEnabled: true } });
});

test("staff are notified only for confirmed orders (COD placed, or paid)", () => {
  assert.equal(isOrderConfirmedForStaff({ status: "PENDING", paymentStatus: "PENDING", paymentMethod: "CASH_ON_DELIVERY" }), true);
  assert.equal(isOrderConfirmedForStaff({ status: "PAID", paymentStatus: "PAID", paymentMethod: "CARD" }), true);
  assert.equal(isOrderConfirmedForStaff({ status: "PENDING", paymentStatus: "PENDING", paymentMethod: "CARD" }), false);
  assert.equal(isOrderConfirmedForStaff({ status: "PENDING", paymentStatus: "FAILED", paymentMethod: "CARD" }), false);
  assert.equal(isOrderConfirmedForStaff({ status: "CANCELLED", paymentStatus: "PENDING", paymentMethod: "CASH_ON_DELIVERY" }), false);
  assert.equal(isOrderConfirmedForStaff({ status: "REFUNDED", paymentStatus: "REFUNDED", paymentMethod: "CARD" }), false);
  assert.equal(paymentStatusText({ paymentStatus: "PENDING", paymentMethod: "CASH_ON_DELIVERY" }), "Cash on Delivery (collect on delivery)");
});

test("product and package dimensions stay separate", () => {
  const product = { itemLength: "20", itemWidth: 10, itemHeight: 5.5, shippingLength: 25, shippingWidth: 15, shippingHeight: 8, shippingWeight: "0.5", lengthUnit: "cm", weightUnit: "kg" };
  assert.equal(productDimensions(product), "20 × 10 × 5.5 cm");
  assert.equal(packageDimensions(product), "25 × 15 × 8 cm");
  assert.equal(shippingWeight(product), "0.5 kg");
  assert.equal(dimensionRows(product).length, 3);
  assert.equal(dimensionRows(product, { includePackage: false }).length, 1);
  assert.equal(dimensionSummary(product), "Product: 20 × 10 × 5.5 cm · Package: 25 × 15 × 8 cm · Weight: 0.5 kg");
  assert.equal(productDimensions({}), null);
  assert.deepEqual(dimensionRows({ itemLength: 0, shippingWeight: null }), []);
});

test("store details validation", () => {
  assert.equal(storeDetailsSchema.safeParse({ name: "A" }).success, false);
  const ok = storeDetailsSchema.parse({ name: "  Dhaka Crafts ", description: "", city: "Dhaka" });
  assert.equal(ok.name, "Dhaka Crafts");
  assert.equal(ok.description, null);
  assert.equal(ok.city, "Dhaka");
});

test("admin navigation has Stores (Marketplace) and Add Product (Products)", () => {
  const marketplace = ADMIN_NAV_GROUPS.find((group) => group.id === "marketplace")!;
  const products = ADMIN_NAV_GROUPS.find((group) => group.id === "products")!;
  assert.ok(marketplace.items.some((item) => item.href === "/admin/stores"));
  assert.ok(products.items.some((item) => item.href === "/admin/catalog/new"));
});

import { readFileSync } from "node:fs";
const source = (file: string) => readFileSync(file, "utf8");

test("COD checkout notifies staff after the order is saved, and a notification error never blocks checkout", () => {
  const checkout = source("src/app/api/checkout/route.ts");
  const codStart = checkout.indexOf('if (parsed.data.paymentMethod === "CASH_ON_DELIVERY") {\n      await recordOrderConversion');
  assert.ok(codStart > 0);
  const cod = checkout.slice(codStart, checkout.indexOf("return NextResponse.json", codStart));
  assert.match(cod, /try \{\s*await notifyStaffOfOrder\(checkout\.created\.id\);\s*\} catch/);
  assert.ok(cod.indexOf("notifyStaffOfOrder") > cod.indexOf("processVendorOrderEmailDeliveries"));
  for (const file of ["src/lib/order-payment-completion.ts", "src/app/api/stripe/webhook/route.ts"]) assert.match(source(file), /try \{\s*await notifyStaffOfOrder\(transition\.orderId\);\s*\} catch/, file);
  assert.match(source("src/app/api/cron/process-order-holds/route.ts"), /processStaffOrderNotifications\(\)\.catch/);
});

test("Admin Add Product: Master Admin publishes, Sub-Admin waits for approval, store address problems are explained", () => {
  const route = source("src/app/api/admin/store-products/route.ts");
  assert.match(route, /const publish = isOwnerRole\(session\.user\.role\);/);
  assert.match(route, /isAdminRole\(session\.user\.role\)/);
  assert.match(route, /findFirst\(\{ where: \{ id: vendorId, isApproved: true \} \}\)/);
  assert.match(route, /missingAddressError: \(missing, vendor\) => `The store "\$\{vendor\.name\}" has no complete shipping address/);
  const core = source("src/lib/product-create.ts");
  assert.match(core, /options\.publish\s*\? \{ isApproved: true, approvalStatus: "APPROVED" as const, status: "ACTIVE" as const/);
  assert.match(core, /: \{ isApproved: false, approvalStatus: "PENDING" as const, status: "DRAFT" as const \}/);
  assert.match(core, /options\.missingAddressError \? options\.missingAddressError\(missingAddress, vendor\)/);
  const vendorRoute = source("src/app/api/vendor/products/route.ts");
  assert.match(vendorRoute, /publish: false/, "vendors keep the approval workflow");
});

test("email reminders run hourly from their own cron with a time budget", () => {
  const vercel = JSON.parse(source("vercel.json")) as { crons: Array<{ path: string; schedule: string }> };
  const cron = vercel.crons.find((entry) => entry.path === "/api/cron/email-reminders");
  assert.ok(cron);
  assert.match(cron!.schedule, /^\d+ \* \* \* \*$/);
  const route = source("src/app/api/cron/email-reminders/route.ts");
  assert.match(route, /export const maxDuration = 300;/);
  assert.match(route, /isAuthorizedCron\(request\)/);
  assert.match(route, /timeBudgetMs: 240_000/);
  assert.doesNotMatch(source("src/app/api/cron/vendor-engagement/route.ts"), /runEmailReminders/);
});
