import assert from "node:assert/strict";
import test from "node:test";
import { requestPasswordReset } from "@/lib/password-reset-request";

test("unknown accounts and email delivery failures receive the same public response", async () => {
  const loggedErrors: unknown[] = [];
  let unknownAccountEmailAttempts = 0;
  const unknownAccount = await requestPasswordReset("unknown@example.test", {
    findAccount: async () => null,
    sendResetEmail: async () => { unknownAccountEmailAttempts += 1; },
    invalidateUnsentToken: async () => {},
    reportError: (_message, error) => loggedErrors.push(error)
  });

  let invalidatedUserId: string | undefined;
  const knownAccount = await requestPasswordReset("customer@example.test", {
    findAccount: async () => ({
      id: "customer-1",
      email: "customer@example.test",
      passwordHash: "hashed-password"
    }),
    sendResetEmail: async () => { throw new Error("SMTP unavailable"); },
    invalidateUnsentToken: async (userId) => { invalidatedUserId = userId; },
    reportError: (_message, error) => loggedErrors.push(error)
  });

  assert.deepEqual(unknownAccount, { requested: true });
  assert.deepEqual(knownAccount, unknownAccount);
  assert.equal(unknownAccountEmailAttempts, 0);
  assert.equal(invalidatedUserId, "customer-1");
  assert.equal(loggedErrors.length, 1);
});
