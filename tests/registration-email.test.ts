import assert from "node:assert/strict";
import { test } from "node:test";
import { sendRegistrationVerification } from "../src/lib/registration-email";

test("does not attempt delivery when email is unconfigured", async () => {
  let called = false;
  assert.equal(await sendRegistrationVerification(false, async () => { called = true; }), false);
  assert.equal(called, false);
});

test("reports successful delivery", async () => {
  assert.equal(await sendRegistrationVerification(true, async () => {}), true);
});

test("reports delivery failure without rejecting registration", async () => {
  assert.equal(await sendRegistrationVerification(true, async () => { throw new Error("test delivery failure"); }), false);
});
