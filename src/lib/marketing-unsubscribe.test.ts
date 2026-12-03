import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarketingUnsubscribeToken, unsubscribeTokenUserId, verifyMarketingUnsubscribeToken } from "./marketing-unsubscribe";

test("unsubscribe links are signed and scoped to the current address", () => {
  const token = createMarketingUnsubscribeToken("user-id", "person@example.com", "test-secret");
  assert.equal(unsubscribeTokenUserId(token), "user-id");
  assert.equal(verifyMarketingUnsubscribeToken(token, "user-id", "person@example.com", "test-secret"), true);
  assert.equal(verifyMarketingUnsubscribeToken(token, "user-id", "changed@example.com", "test-secret"), false);
  assert.equal(verifyMarketingUnsubscribeToken(token, "user-id", "person@example.com", "wrong-secret"), false);
  assert.equal(unsubscribeTokenUserId(`${token}.extra`), null);
});
