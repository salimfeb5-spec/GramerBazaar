import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { decryptSocialToken, encryptSocialToken, getSocialEncryptionKey } from "./social-crypto";
import { createMetaState, readMetaState } from "./meta-oauth-state";
import { classifyConnectionHealth, pageCanPublish } from "./social-health";
import { loadMetaConfig, missingScopes, requiredMetaScopes } from "./meta-config";
import { parseSocialSettings } from "./social-settings";

const key = randomBytes(32);

test("social tokens round-trip, are randomized, and are bound to their record", () => {
  const first = encryptSocialToken("page-token", "social-account:FACEBOOK_PAGE:1", key);
  assert.notEqual(first, encryptSocialToken("page-token", "social-account:FACEBOOK_PAGE:1", key));
  assert.ok(!first.includes("page-token"));
  assert.equal(decryptSocialToken(first, "social-account:FACEBOOK_PAGE:1", key), "page-token");
  assert.throws(() => decryptSocialToken(first, "social-account:FACEBOOK_PAGE:2", key));
  assert.throws(() => decryptSocialToken(first, "social-account:FACEBOOK_PAGE:1", randomBytes(32)));
  assert.throws(() => decryptSocialToken(`${first.slice(0, 20)}${first[20] === "A" ? "B" : "A"}${first.slice(21)}`, "social-account:FACEBOOK_PAGE:1", key));
});

test("encryption key must be configured as 32 base64 bytes", () => {
  assert.throws(() => getSocialEncryptionKey({}));
  assert.throws(() => getSocialEncryptionKey({ SOCIAL_TOKEN_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") }));
  assert.equal(getSocialEncryptionKey({ SOCIAL_TOKEN_ENCRYPTION_KEY: key.toString("base64") }).length, 32);
});

test("OAuth state is signed, expires, and rejects tampering", () => {
  const now = Date.now();
  const state = createMetaState("admin-1", "secret", now);
  assert.equal(readMetaState(state, "secret", now + 1000)?.adminId, "admin-1");
  assert.equal(readMetaState(state, "other-secret", now + 1000), null);
  assert.equal(readMetaState(state, "secret", now + 11 * 60 * 1000), null);
  const [payload, signature] = state.split(".");
  const forged = Buffer.from(JSON.stringify({ nonce: "x", adminId: "admin-2", expiresAt: now + 60000 })).toString("base64url");
  assert.equal(readMetaState(`${forged}.${signature}`, "secret", now), null);
  assert.equal(readMetaState(`${payload}`, "secret", now), null);
  assert.equal(readMetaState(null, "secret", now), null);
});

test("connection health flags invalid, expired, missing-permission and soon-expiring tokens", () => {
  const now = new Date("2026-11-11T12:00:00Z");
  const scopes = [...requiredMetaScopes];
  assert.equal(classifyConnectionHealth({ isValid: false, expiresAt: null, scopes, userId: "1" }, now).status, "EXPIRED");
  assert.equal(classifyConnectionHealth({ isValid: true, expiresAt: new Date("2026-11-10T00:00:00Z"), scopes, userId: "1" }, now).status, "EXPIRED");
  const missing = classifyConnectionHealth({ isValid: true, expiresAt: null, scopes: scopes.slice(1), userId: "1" }, now);
  assert.equal(missing.status, "ACTIVE");
  assert.deepEqual(missing.missing, [requiredMetaScopes[0]]);
  assert.match(classifyConnectionHealth({ isValid: true, expiresAt: new Date("2026-11-15T00:00:00Z"), scopes, userId: "1" }, now).warning ?? "", /expires on 2026-11-15/);
  assert.deepEqual(classifyConnectionHealth({ isValid: true, expiresAt: null, scopes, userId: "1" }, now), { status: "ACTIVE", warning: null, missing: [] });
  assert.deepEqual(missingScopes(scopes), []);
});

test("pages need content permission to publish", () => {
  assert.equal(pageCanPublish(["ANALYZE"]), false);
  assert.equal(pageCanPublish(["CREATE_CONTENT"]), true);
  assert.equal(pageCanPublish(["MANAGE"]), true);
  assert.equal(pageCanPublish([]), true);
});

test("Meta config requires app credentials and a site URL, and validates the Graph version", () => {
  assert.equal(loadMetaConfig({}), null);
  const base = { META_APP_ID: "1", META_APP_SECRET: "s", NEXT_PUBLIC_SITE_URL: "https://example.com/" };
  assert.equal(loadMetaConfig(base), null, "the Graph version must be set explicitly");
  const config = loadMetaConfig({ ...base, META_GRAPH_VERSION: "v26.0" });
  assert.equal(config?.redirectUri, "https://example.com/api/admin/social/meta/callback");
  assert.equal(config?.graphVersion, "v26.0");
  assert.deepEqual([...requiredMetaScopes].sort(), ["instagram_basic", "instagram_content_publish", "pages_manage_posts", "pages_read_engagement", "pages_show_list"]);
  assert.throws(() => loadMetaConfig({ META_APP_ID: "1", META_APP_SECRET: "s", NEXT_PUBLIC_SITE_URL: "https://example.com", META_GRAPH_VERSION: "latest" }));
});

test("social settings default to disabled and always require re-approval on price change", () => {
  assert.deepEqual(parseSocialSettings(null), { enabled: false, maxPostsPerDay: 5, requireReapprovalOnPriceChange: true });
  assert.equal(parseSocialSettings("not json").enabled, false);
  assert.equal(parseSocialSettings(JSON.stringify({ enabled: true, maxPostsPerDay: 3, requireReapprovalOnPriceChange: false })).enabled, false);
});
