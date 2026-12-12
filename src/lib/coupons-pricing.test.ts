import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanCouponCode, couponDiscount, couponKey, validPercent } from "@/lib/coupons";
import { discountPercent, priceDisplay } from "@/lib/pricing";
import { ADMIN_NAV_GROUPS, activeAdminHref, adminNavFor } from "@/lib/admin-nav";
import { OWNER_ONLY_ADMIN_ROUTES } from "@/lib/admin-roles";
import { adminPasswordProblem, passwordChecks } from "@/lib/password-strength";

test("coupon: ৳10,000 with 10% → ৳9,000; 100% → ৳0; 0% → unchanged", () => {
  assert.deepEqual(couponDiscount(10000, 10), { discountAmount: 1000, finalTotal: 9000 });
  assert.deepEqual(couponDiscount(10000, 100), { discountAmount: 10000, finalTotal: 0 });
  assert.deepEqual(couponDiscount(10000, 0), { discountAmount: 0, finalTotal: 10000 });
  assert.deepEqual(couponDiscount(999.99, 12.5), { discountAmount: 125, finalTotal: 874.99 });
  assert.equal(couponDiscount(500, 150).finalTotal, 500, "an invalid percent never discounts");
});

test("coupon: codes match case-insensitively; percent must be 0-100", () => {
  assert.equal(couponKey("  save10 "), "SAVE10");
  assert.equal(cleanCouponCode(" Eid   Offer "), "Eid Offer");
  assert.ok(validPercent(0) && validPercent(100) && validPercent(12.5));
  assert.ok(!validPercent(-1) && !validPercent(101) && !validPercent(Number.NaN));
});

test("pricing: discount % and display only when the original price is higher", () => {
  assert.equal(discountPercent(1500, 1200), 20);
  assert.equal(discountPercent(1200, 1200), 0);
  assert.equal(discountPercent(null, 1200), 0);
  assert.equal(discountPercent(1000, 1200), 0);
  assert.deepEqual(priceDisplay(1200, 1500), { selling: 1200, original: 1500, percent: 20 });
  assert.deepEqual(priceDisplay(1200, null), { selling: 1200, original: null, percent: 0 });
  assert.deepEqual(priceDisplay(1200, 1500, 100), { selling: 1300, original: 1600, percent: 20 });
});

test("admin nav: six sections; Sub-Admins never see owner-only pages; every old page is still reachable", () => {
  assert.deepEqual(ADMIN_NAV_GROUPS.map((group) => group.label), ["Dashboard", "Orders & Customers", "Marketplace", "Products & Fulfillment", "Marketing & Content", "Security"]);
  const subAdminHrefs = adminNavFor(false).flatMap((group) => group.items.map((item) => item.href));
  for (const route of OWNER_ONLY_ADMIN_ROUTES) assert.ok(!subAdminHrefs.includes(route), route);
  const ownerHrefs = adminNavFor(true).flatMap((group) => group.items.map((item) => item.href));
  for (const href of ["/admin", "/admin/users", "/admin/vendors", "/admin/affiliates", "/admin/affiliate-payouts", "/admin/orders", "/admin/payouts", "/admin/returns", "/admin/payment-disputes", "/admin/payments-health", "/admin/security-audit", "/account/security", "/admin/catalog", "/admin/products", "/admin/shipping-readiness", "/admin/reviews", "/admin/marketing", "/admin/marketing/google-merchant", "/admin/cj", "/admin/dropbazar", "/admin/social", "/admin/commissions", "/admin/analytics", "/admin/homepage", "/admin/support", "/admin/ai", "/admin/coupons", "/admin/change-password", "/admin/categories"]) assert.ok(ownerHrefs.includes(href), href);
  assert.ok(subAdminHrefs.includes("/admin/coupons") && subAdminHrefs.includes("/admin/change-password"));
  assert.equal(activeAdminHref("/admin/marketing/google-merchant", ADMIN_NAV_GROUPS), "/admin/marketing/google-merchant");
  assert.equal(activeAdminHref("/admin/marketing/campaigns", ADMIN_NAV_GROUPS), "/admin/marketing");
});

test("admin password strength", () => {
  assert.equal(passwordChecks("Abcdefghij1!").every((check) => check.ok), true);
  assert.ok(adminPasswordProblem("short1!A"));
  assert.ok(adminPasswordProblem("abcdefghijk1!"), "needs upper case");
  assert.ok(adminPasswordProblem("Salimadmin12!", { email: "salimadmin@example.com" }), "no email in password");
  assert.equal(adminPasswordProblem("River-Mango-42!x"), null);
});
