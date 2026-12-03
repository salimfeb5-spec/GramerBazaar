import { test } from "node:test";
import assert from "node:assert/strict";
import { CjApiError, cjBaseUrl, cjRequest, CJ_DEFAULT_BASE_URL, CJ_MIN_GAP_MS } from "@/lib/cj/client";
import { createMockCj } from "@/lib/cj/testing/mock-cj";

const noSleep = async () => undefined;

test("CJ client: default base URL is the documented v2 endpoint", () => {
  assert.equal(CJ_DEFAULT_BASE_URL, "https://developers.cjdropshipping.com/api2.0/v1");
  assert.equal(cjBaseUrl({}), CJ_DEFAULT_BASE_URL);
  assert.equal(cjBaseUrl({ CJ_API_BASE_URL: "http://localhost:9/api2.0/v1/" }), "http://localhost:9/api2.0/v1");
});

test("CJ client: unwraps the envelope and sends CJ-Access-Token + query params", async () => {
  const cj = createMockCj();
  const tokens = await cjRequest<{ accessToken: string }>("/authentication/getAccessToken", { method: "POST", body: { apiKey: cj.validApiKey }, fetchImpl: cj.fetchImpl, unthrottled: true });
  const data = await cjRequest<unknown[]>("/product/getCategory", { accessToken: tokens.accessToken, query: { a: 1, empty: "", none: undefined }, fetchImpl: cj.fetchImpl, unthrottled: true });
  assert.equal(data.length, 2);
  const last = cj.calls.at(-1)!;
  assert.equal(last.headers["CJ-Access-Token"], tokens.accessToken);
  assert.equal(last.path, "/product/getCategory?a=1");
});

test("CJ client: CJ business errors become CjApiError (no retry); auth codes are flagged", async () => {
  const cj = createMockCj();
  await assert.rejects(cjRequest("/authentication/getAccessToken", { method: "POST", body: { apiKey: "wrong-key-123" }, fetchImpl: cj.fetchImpl, unthrottled: true }), (error: unknown) => error instanceof CjApiError && error.code === 1601000 && !error.isAuthError);
  await assert.rejects(cjRequest("/product/getCategory", { accessToken: "stale", fetchImpl: cj.fetchImpl, unthrottled: true }), (error: unknown) => error instanceof CjApiError && error.code === 1600001 && error.isAuthError);
  assert.equal(cj.calls.length, 2);
});

test("CJ client: retries HTTP 429/5xx then succeeds; gives up after 3 attempts", async () => {
  const cj = createMockCj();
  cj.state.failNext.push({ status: 429, body: { code: 1600200, message: "Too many requests" } }, { status: 502 });
  const data = await cjRequest<{ accessToken: string }>("/authentication/getAccessToken", { method: "POST", body: { apiKey: cj.validApiKey }, fetchImpl: cj.fetchImpl, sleep: noSleep, unthrottled: true });
  assert.ok(data.accessToken);
  assert.equal(cj.calls.length, 3);
  cj.state.failNext.push({ status: 503 }, { status: 503 }, { status: 503 });
  await assert.rejects(cjRequest("/authentication/getAccessToken", { method: "POST", body: { apiKey: cj.validApiKey }, fetchImpl: cj.fetchImpl, sleep: noSleep, unthrottled: true }), (error: unknown) => error instanceof CjApiError && error.httpStatus === 503);
});

test("CJ client: throttle keeps ≥ 1.1 s between CJ calls (QPS = 1)", async () => {
  const cj = createMockCj();
  const waits: number[] = [];
  const sleep = async (ms: number) => { waits.push(ms); };
  await Promise.all([1, 2, 3].map(() => cjRequest("/authentication/getAccessToken", { method: "POST", body: { apiKey: cj.validApiKey }, fetchImpl: cj.fetchImpl, sleep })));
  assert.equal(cj.calls.length, 3);
  assert.ok(waits.filter((ms) => ms > CJ_MIN_GAP_MS - 50).length >= 2, `expected two throttle waits, got ${waits.join(",")}`);
});
