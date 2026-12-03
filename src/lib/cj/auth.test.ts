import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { accessTokenHealth, CjNotConnectedError, createCjAuth, parseTokenResponse, type CjConnectionStore, type CjStoredConnection } from "@/lib/cj/auth";
import { CjApiError } from "@/lib/cj/client";
import { createMockCj } from "@/lib/cj/testing/mock-cj";

process.env.CJ_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");

function memoryStore() {
  let row: (CjStoredConnection & Record<string, unknown>) | null = null;
  const store: CjConnectionStore = {
    async load() { return row ? { ...row } : null; },
    async save(update) { row = { apiKeyEnc: null, accessTokenEnc: null, refreshTokenEnc: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null, openIdEnc: null, status: "DISCONNECTED", ...(row ?? {}), ...update }; }
  };
  return { store, get row() { return row; }, set(update: Partial<CjStoredConnection>) { row = { ...row!, ...update }; } };
}

function setup(now = new Date("2026-11-29T12:00:00Z")) {
  const cj = createMockCj();
  const mem = memoryStore();
  let clock = now;
  const auth = createCjAuth({ store: mem.store, requestOptions: { fetchImpl: cj.fetchImpl, unthrottled: true, sleep: async () => undefined }, now: () => clock });
  return { cj, mem, auth, setNow: (date: Date) => { clock = date; } };
}

test("CJ auth: connect stores only encrypted secrets, last-4 and expiry dates", async () => {
  const { cj, mem, auth } = setup();
  const result = await auth.connect(cj.validApiKey);
  assert.equal(result.accessTokenExpiresAt.toISOString(), "2027-05-27T16:00:00.000Z");
  const stored = JSON.stringify(mem.row);
  for (const secret of [cj.validApiKey, "access-1", "refresh-1", "987654"]) assert.ok(!stored.includes(secret), `${secret} stored in plaintext`);
  assert.equal(mem.row?.status, "CONNECTED");
  assert.equal(mem.row?.apiKeyLast4, cj.validApiKey.slice(-4));
});

test("CJ auth: a wrong API key is rejected by CJ and nothing is stored", async () => {
  const { mem, auth } = setup();
  await assert.rejects(auth.connect("CJ999@api@not-a-real-key"), CjApiError);
  assert.equal(mem.row, null);
});

test("CJ auth: valid token is reused without calling CJ", async () => {
  const { cj, auth } = setup();
  await auth.connect(cj.validApiKey);
  const before = cj.calls.length;
  const token = await auth.getAccessToken();
  assert.equal(token.accessToken, "access-1");
  assert.equal(token.refreshed, false);
  assert.equal(cj.calls.length, before);
});

test("CJ auth: auto refresh 7 days before expiry using the refresh token; openId is kept", async () => {
  const { cj, mem, auth, setNow } = setup();
  await auth.connect(cj.validApiKey);
  const openIdBefore = mem.row?.openIdEnc;
  setNow(new Date("2027-05-22T00:00:00Z")); // < 7 days left
  assert.equal(accessTokenHealth(mem.row!.accessTokenExpiresAt, new Date("2027-05-22T00:00:00Z")), "REFRESH_DUE");
  const token = await auth.getAccessToken();
  assert.deepEqual([token.accessToken, token.refreshed, token.method], ["access-2", true, "refreshToken"]);
  assert.equal(cj.calls.at(-1)?.path, "/authentication/refreshAccessToken");
  assert.ok(mem.row?.openIdEnc, "openId still stored after refresh");
  assert.notEqual(mem.row?.openIdEnc, undefined);
  assert.ok(openIdBefore);
});

test("CJ auth: expired refresh token falls back to the stored API key", async () => {
  const { cj, mem, auth, setNow } = setup();
  await auth.connect(cj.validApiKey);
  mem.set({ refreshTokenExpiresAt: new Date("2026-12-01T00:00:00Z"), accessTokenExpiresAt: new Date("2026-12-01T00:00:00Z") });
  setNow(new Date("2026-12-02T00:00:00Z"));
  const token = await auth.getAccessToken();
  assert.equal(token.method, "apiKey");
  assert.equal(cj.calls.at(-1)?.path, "/authentication/getAccessToken");
});

test("CJ auth: when CJ rejects a token mid-life, call() refreshes once and retries", async () => {
  const { cj, auth } = setup();
  await auth.connect(cj.validApiKey);
  cj.state.revokeAll(); // CJ-side invalidation (e.g. key regenerated)
  const categories = await auth.call<unknown[]>("/product/getCategory");
  assert.equal(categories.length, 2);
  const paths = cj.calls.map((call) => call.path);
  assert.deepEqual(paths.slice(-3), ["/product/getCategory", "/authentication/refreshAccessToken", "/product/getCategory"]);
});

test("CJ auth: not connected → CjNotConnectedError; disconnect logs out and wipes credentials", async () => {
  const { cj, mem, auth } = setup();
  await assert.rejects(auth.getAccessToken(), CjNotConnectedError);
  await auth.connect(cj.validApiKey);
  const result = await auth.disconnect();
  assert.equal(result.loggedOut, true);
  assert.equal(cj.calls.at(-1)?.path, "/authentication/logout");
  assert.equal(mem.row?.apiKeyEnc, null);
  assert.equal(mem.row?.accessTokenEnc, null);
  assert.equal(mem.row?.status, "DISCONNECTED");
  assert.equal(mem.row?.enabled, false);
  await assert.rejects(auth.getAccessToken(), CjNotConnectedError);
});

test("CJ auth: unreadable expiry dates fall back to a short life (refresh early)", () => {
  const now = new Date("2026-11-29T00:00:00Z");
  const tokens = parseTokenResponse({ accessToken: "a", refreshToken: "r", accessTokenExpiryDate: "not-a-date", refreshTokenExpiryDate: "" }, now, "1");
  assert.equal(tokens.accessTokenExpiresAt.toISOString(), "2026-12-14T00:00:00.000Z");
  assert.equal(tokens.openId, "1");
  assert.throws(() => parseTokenResponse({ accessToken: "a" }, now));
});
