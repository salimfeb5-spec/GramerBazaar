import assert from "node:assert/strict";
import { test } from "node:test";
import { createMetaClient, MetaApiError } from "./meta-client";
import { appSecretProof } from "./meta-config";

const config = { appId: "app", appSecret: "secret", graphVersion: "v21.0", redirectUri: "https://example.com/api/admin/social/meta/callback" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("authorization URL requests the publishing scopes with the signed state", () => {
  const url = new URL(createMetaClient(config).buildAuthorizationUrl("state-1"));
  assert.equal(url.pathname, "/v21.0/dialog/oauth");
  assert.equal(url.searchParams.get("state"), "state-1");
  assert.equal(url.searchParams.get("redirect_uri"), config.redirectUri);
  assert.match(url.searchParams.get("scope") ?? "", /pages_manage_posts.*instagram_content_publish/);
});

test("page listing returns Page tokens with linked Instagram accounts and sends appsecret_proof", async () => {
  const seen: URL[] = [];
  const client = createMetaClient(config, (async (input: URL | string | Request) => {
    seen.push(new URL(input.toString()));
    return json({ data: [
      { id: "p1", name: "Shop", access_token: "page-token", tasks: ["CREATE_CONTENT"], instagram_business_account: { id: "ig1", username: "shop" } },
      { id: "p2", name: "No token" }
    ] });
  }) as typeof fetch);
  const pages = await client.listPages("user-token");
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].instagram, { id: "ig1", username: "shop" });
  assert.equal(seen[0].searchParams.get("appsecret_proof"), appSecretProof("user-token", "secret"));
});

test("Meta errors keep their code and flag tokens that need reconnecting", async () => {
  const client = createMetaClient(config, (async () => json({ error: { message: "Invalid OAuth access token.", code: 190 } }, 400)) as typeof fetch);
  await assert.rejects(() => client.checkPage("p1", "bad"), (error: unknown) => error instanceof MetaApiError && error.requiresReconnect && error.code === 190);
  const unreachable = createMetaClient(config, (async () => { throw new Error("network"); }) as typeof fetch);
  await assert.rejects(() => unreachable.checkPage("p1", "t"), (error: unknown) => error instanceof MetaApiError && !error.requiresReconnect && error.status === 0);
});

test("token inspection reports validity, expiry and scopes", async () => {
  const client = createMetaClient(config, (async () => json({ data: { is_valid: true, expires_at: 1900000000, scopes: ["pages_show_list"], user_id: "u1" } })) as typeof fetch);
  const info = await client.inspectToken("t");
  assert.equal(info.isValid, true);
  assert.equal(info.expiresAt?.getTime(), 1900000000 * 1000);
  assert.deepEqual(info.scopes, ["pages_show_list"]);
});

test("authorization URL also requests the insights scopes", () => {
  const scope = new URL(createMetaClient(config).buildAuthorizationUrl("s")).searchParams.get("scope") ?? "";
  assert.ok(scope.split(",").includes("read_insights"));
  assert.ok(scope.split(",").includes("instagram_manage_insights"));
});

test("insights: Facebook parses engagement and metrics, unsupported metrics become unavailable", async () => {
  const client = createMetaClient(config, (async (input: URL | string | Request) => {
    const url = new URL(input.toString());
    const metric = url.searchParams.get("metric");
    if (!metric) return json({ reactions: { summary: { total_count: 7 } }, comments: { summary: { total_count: 2 } }, shares: { count: 1 } });
    if (metric === "post_media_view") return json({ data: [{ name: metric, values: [{ value: 120 }] }] });
    if (metric === "post_clicks") return json({ error: { message: "invalid metric", code: 100 } }, 400);
    return json({ data: [{ name: metric, values: [{ value: 90 }] }] });
  }) as typeof fetch);
  const insights = await client.getFacebookPostInsights("p_1", "t");
  assert.deepEqual(insights, { likes: 7, comments: 2, shares: 1, impressions: 120, reach: 90, unavailable: ["clicks"] });
});

test("insights: Instagram reads total_value metrics and rethrows other Meta errors", async () => {
  const ok = createMetaClient(config, (async (input: URL | string | Request) => {
    const metric = new URL(input.toString()).searchParams.get("metric");
    if (!metric) return json({ like_count: 4, comments_count: 1 });
    return json({ data: [{ name: metric, total_value: { value: 10 } }] });
  }) as typeof fetch);
  assert.deepEqual(await ok.getInstagramMediaInsights("m1", "t"), { likes: 4, comments: 1, impressions: 10, reach: 10, shares: 10, saves: 10, unavailable: [] });
  const denied = createMetaClient(config, (async (input: URL | string | Request) => {
    if (!new URL(input.toString()).searchParams.get("metric")) return json({ like_count: 1, comments_count: 0 });
    return json({ error: { message: "expired", code: 190 } }, 400);
  }) as typeof fetch);
  await assert.rejects(() => denied.getInstagramMediaInsights("m1", "t"), (error: unknown) => error instanceof MetaApiError && error.requiresReconnect);
});