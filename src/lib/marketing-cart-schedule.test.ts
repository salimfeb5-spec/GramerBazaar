import assert from "node:assert/strict";
import { test } from "node:test";
import { cartFingerprint, cartReminderDueTimes } from "./marketing-cart-schedule";

test("cart fingerprints are order-independent and distinguish option and quantity changes", () => {
  const lines = [{ productId: "a", quantity: 1, variant: "red" }, { productId: "b", quantity: 2 }];
  assert.equal(cartFingerprint(lines), cartFingerprint([...lines].reverse()));
  assert.notEqual(cartFingerprint(lines), cartFingerprint([{ ...lines[0], variant: "green" }, lines[1]]));
  assert.notEqual(cartFingerprint(lines), cartFingerprint([{ ...lines[0], quantity: 2 }, lines[1]]));
  assert.notEqual(cartFingerprint(lines), cartFingerprint([lines[0]]));
  assert.equal(cartFingerprint([{ productId: "x", quantity: 1 }]), cartFingerprint([{ productId: "x", quantity: 1, variant: null }]));
});

test("cart reminders are due 24 hours, 7 days and 14 days after last activity", () => {
  const lastActivity = new Date("2026-11-10T12:00:00.000Z");
  assert.deepEqual(cartReminderDueTimes(lastActivity, 24, 168, 336).map((date) => date.toISOString()),
    ["2026-11-11T12:00:00.000Z", "2026-11-17T12:00:00.000Z", "2026-11-24T12:00:00.000Z"]);
  assert.throws(() => cartReminderDueTimes(lastActivity, 24, 168, 100));
  assert.throws(() => cartReminderDueTimes(lastActivity, 24, 1));
  assert.throws(() => cartReminderDueTimes(new Date("invalid"), 1, 24));
  assert.throws(() => cartReminderDueTimes(lastActivity, 1, 8761));
  assert.throws(() => cartReminderDueTimes(lastActivity, 1.5, 24));
});
