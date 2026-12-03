import { test } from "node:test";
import assert from "node:assert/strict";
import { customerOrderPath, guestCheckoutSchema, guestOrderPath, guestOrderToken, verifyGuestOrderToken } from "@/lib/guest-checkout";

test("guest order token verifies only for its own order", () => {
  const token = guestOrderToken("order_a");
  assert.equal(verifyGuestOrderToken("order_a", token), true);
  assert.equal(verifyGuestOrderToken("order_b", token), false);
  assert.equal(verifyGuestOrderToken("order_a", `${token.slice(0, -1)}x`), false);
  assert.equal(verifyGuestOrderToken("order_a", undefined), false);
  assert.equal(verifyGuestOrderToken("order_a", ""), false);
});

test("guest order links", () => {
  assert.match(guestOrderPath("order_a"), /^\/order-status\/order_a\?t=[A-Za-z0-9_-]{43}$/);
  assert.equal(customerOrderPath("order_a", false), "/orders/order_a");
  assert.equal(customerOrderPath("order_a", true), guestOrderPath("order_a"));
});

test("guest checkout requires name, email and phone; account creation defaults off", () => {
  const ok = guestCheckoutSchema.parse({ name: "Asha Rahman", email: "Asha@Example.com ", phone: "01712-345678" });
  assert.equal(ok.phone, "+8801712345678");
  assert.equal(ok.email, "asha@example.com");
  assert.equal(ok.createAccount, false);
  assert.equal(guestCheckoutSchema.safeParse({ name: "Asha Rahman", email: "asha@example.com" }).success, false);
  assert.equal(guestCheckoutSchema.safeParse({ name: "Asha Rahman", email: "not-an-email", phone: "01712345678" }).success, false);
  assert.equal(guestCheckoutSchema.safeParse({ name: "Asha Rahman", email: "asha@example.com", phone: "12" }).success, false);
  assert.equal(guestCheckoutSchema.safeParse({ name: "Asha Rahman", email: "asha@example.com", phone: "(215) 555-0100" }).success, false);
  assert.equal(guestCheckoutSchema.safeParse({ name: "A", email: "asha@example.com", phone: "01712345678" }).success, false);
});
