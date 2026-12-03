import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const origin = "https://shop.example.test";
const cronSecret = "cron-secret";

test("social admin and cron routes", async (t) => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  const keys = ["DATABASE_URL", "NEXTAUTH_URL", "CRON_SECRET", "META_APP_ID", "META_APP_SECRET", "META_GRAPH_VERSION", "NEXT_PUBLIC_SITE_URL", "SOCIAL_TOKEN_ENCRYPTION_KEY"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  let disconnect: (() => Promise<void>) | undefined;
  try {
    await db.exec(`
      CREATE TYPE "Role" AS ENUM ('CUSTOMER', 'VENDOR', 'ADMIN', 'AFFILIATE');
      CREATE TYPE "NotificationType" AS ENUM ('ADMIN_MESSAGE');
      CREATE TABLE "User" ("id" text PRIMARY KEY, "name" text, "email" text, "role" "Role" NOT NULL, "isActive" boolean NOT NULL);
      CREATE TABLE "Vendor" ("id" text PRIMARY KEY, "userId" text NOT NULL, "slug" text NOT NULL, "isApproved" boolean NOT NULL, "affiliateProgramEnabled" boolean NOT NULL, "affiliateCommissionPercent" numeric NOT NULL);
      CREATE TABLE "Product" ("id" text PRIMARY KEY, "name" text NOT NULL DEFAULT 'Product', "slug" text NOT NULL, "isActive" boolean NOT NULL, "isApproved" boolean NOT NULL, "status" text NOT NULL, "vendorId" text);
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "userId" text NOT NULL);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "productId" text NOT NULL, "vendorId" text, "unitPrice" numeric(12,2) NOT NULL, "quantity" integer NOT NULL, "marketplaceFee" numeric(12,2) NOT NULL DEFAULT 0);
      CREATE TABLE "SiteSetting" ("key" text PRIMARY KEY, "value" text NOT NULL, "updatedAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "RateLimitBucket" ("key" text PRIMARY KEY, "hits" integer NOT NULL, "resetAt" timestamp NOT NULL);
      CREATE TABLE "Notification" ("id" text PRIMARY KEY, "userId" text NOT NULL, "orderId" text, "title" text NOT NULL, "message" text NOT NULL, "type" "NotificationType" NOT NULL DEFAULT 'ADMIN_MESSAGE', "isRead" boolean NOT NULL DEFAULT false, "href" text, "createdAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "AffiliateEarning" ("id" text PRIMARY KEY, "orderItemId" text NOT NULL UNIQUE, "affiliateId" text NOT NULL, "amount" numeric(12,2) NOT NULL, "reversedAmount" numeric(12,2) NOT NULL DEFAULT 0, "status" text NOT NULL DEFAULT 'PENDING', "createdAt" timestamp NOT NULL DEFAULT now(), "updatedAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "ReturnCase" ("id" text PRIMARY KEY, "orderItemId" text NOT NULL);
      CREATE TABLE "StripeRefundRecord" ("id" text PRIMARY KEY, "caseId" text NOT NULL, "amount" numeric(12,2) NOT NULL, "status" text NOT NULL);
      INSERT INTO "User" ("id","role","isActive") VALUES ('admin','ADMIN',true), ('cust','CUSTOMER',true);`);
    for (const migration of ["20261110220000_affiliate_links", "20261110230000_affiliate_attribution", "20261111000000_affiliate_click_events", "20261111070000_social_meta_foundation", "20261111160000_social_publishing", "20261111190000_social_scheduling", "20261111210000_social_analytics", "20261111230000_meta_compliance"]) {
      await db.exec(await readFile(`prisma/migrations/${migration}/migration.sql`, "utf8"));
    }
    await server.start();
    process.env.DATABASE_URL = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1`;
    process.env.NEXTAUTH_URL = origin;
    process.env.CRON_SECRET = cronSecret;
    process.env.SOCIAL_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    for (const key of ["META_APP_ID", "META_APP_SECRET", "META_GRAPH_VERSION", "NEXT_PUBLIC_SITE_URL"]) delete process.env[key];
    const { prisma } = await import("@/lib/prisma");
    disconnect = () => prisma.$disconnect();
    const { socialAdminDeps } = await import("@/lib/social-admin-api");
    const posts = await import("@/lib/social-posts");
    const reportRoute = await import("../app/api/admin/social/analytics/report/route");
    const clickRoute = await import("../app/api/admin/social/analytics/route");
    const insightsRoute = await import("../app/api/admin/social/analytics/insights/route");
    const spendRoute = await import("../app/api/admin/social/campaigns/[campaignId]/route");
    const campaignsRoute = await import("../app/api/admin/social/campaigns/route");
    const queueRoute = await import("../app/api/admin/social/posts/route");
    const postRoute = await import("../app/api/admin/social/posts/[postId]/route");
    const cronSocial = await import("../app/api/cron/social/route");
    const cronInsights = await import("../app/api/cron/social-insights/route");
    const cronHealth = await import("../app/api/cron/social-health/route");

    type Session = { user: { id: string; role: string } } | null;
    let session: Session = { user: { id: "admin", role: "ADMIN" } };
    socialAdminDeps.getSession = (async () => session) as unknown as typeof socialAdminDeps.getSession;
    posts.socialPostDeps.evaluateProduct = (async () => ({ eligible: true, warnings: [], content: { priceFingerprint: "fp" } })) as unknown as typeof posts.socialPostDeps.evaluateProduct;
    await prisma.siteSetting.create({ data: { key: "social_media_settings", value: JSON.stringify({ enabled: true, maxPostsPerDay: 25, requireReapprovalOnPriceChange: true }) } });
    const { accountContext } = await import("@/lib/social-connection");
    const { encryptSocialToken } = await import("@/lib/social-crypto");
    const connection = await prisma.socialConnection.create({ data: { metaUserId: "meta", connectedById: "admin", tokenCipher: "c" } });
    const account = await prisma.socialAccount.create({ data: { connectionId: connection.id, platform: "FACEBOOK_PAGE", externalId: "pg", name: "Page", isEnabled: true, pageTokenCipher: encryptSocialToken("tok", accountContext("FACEBOOK_PAGE", "pg")) } });
    const makePost = (status: "DRAFT" | "PENDING_APPROVAL" | "APPROVED", key: string) => prisma.socialPost.create({ data: { accountId: account.id, createdById: "admin", caption: "Caption", status, deduplicationKey: key, snapshot: { productId: null } } });

    const get = (path: string) => new Request(`${origin}${path}`);
    const mutate = (path: string, method: string, body: unknown, headers: Record<string, string> = { origin }) =>
      new Request(`${origin}${path}`, { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers } });
    const cron = (secret?: string) => new Request(`${origin}/api/cron/x`, { headers: secret ? { authorization: `Bearer ${secret}` } : {} });
    const ids = (id: string) => ({ params: Promise.resolve({ campaignId: id, postId: id }) });

    await t.test("every admin read endpoint is admin-only", async () => {
      for (const who of [null, { user: { id: "cust", role: "CUSTOMER" } }] as Session[]) {
        session = who;
        assert.equal((await reportRoute.GET(get("/r"))).status, 403);
        assert.equal((await clickRoute.GET(get("/r"))).status, 403);
        assert.equal((await queueRoute.GET(get("/r"))).status, 403);
        assert.equal((await campaignsRoute.GET()).status, 403);
        assert.equal((await postRoute.GET(get("/r"), ids("x"))).status, 403);
      }
      session = { user: { id: "admin", role: "ADMIN" } };
    });

    await t.test("every admin mutation rejects cross-origin, non-admin and anonymous callers", async () => {
      const targets: Array<() => Promise<Response>> = [
        (headers = {}) => insightsRoute.POST(mutate("/x", "POST", {}, headers)),
        (headers = {}) => spendRoute.PATCH(mutate("/x", "PATCH", { spend: 1 }, headers), ids("c")),
        (headers = {}) => postRoute.POST(mutate("/x", "POST", { action: "approve" }, headers), ids("p"))
      ] as never;
      for (const call of targets) {
        const run = call as unknown as (headers?: Record<string, string>) => Promise<Response>;
        assert.equal((await run({ origin: "https://evil.example" })).status, 403, "cross-origin");
        assert.equal((await run({})).status, 403, "missing origin");
        session = { user: { id: "cust", role: "CUSTOMER" } };
        assert.equal((await run({ origin })).status, 403, "non-admin");
        session = null;
        assert.equal((await run({ origin })).status, 403, "anonymous");
        session = { user: { id: "admin", role: "ADMIN" } };
      }
    });

    await t.test("report endpoint validates input and returns the report shape", async () => {
      assert.equal((await reportRoute.GET(get("/r?from=nope"))).status, 400);
      assert.equal((await reportRoute.GET(get("/r?from=2026-01-02&to=2026-01-01"))).status, 400);
      assert.equal((await reportRoute.GET(get("/r?from=2024-01-01&to=2026-01-01"))).status, 400, "over a year");
      assert.equal((await reportRoute.GET(get("/r?platform=TWITTER"))).status, 400);
      assert.equal((await reportRoute.GET(get("/r?segment=VENDOR"))).status, 400);
      const ok = await reportRoute.GET(get("/r?platform=INSTAGRAM&segment=HOUSE"));
      assert.equal(ok.status, 200);
      const body = await ok.json() as Record<string, unknown>;
      for (const key of ["range", "totals", "byPlatform", "bySegment", "byPlatformSegment", "campaigns", "posts", "notes"]) assert.ok(key in body, key);
      assert.equal((body.byPlatformSegment as unknown[]).length, 4);
      assert.equal((body.totals as { netRevenue: number }).netRevenue, 0);
    });

    await t.test("click analytics endpoint validates range", async () => {
      assert.equal((await clickRoute.GET(get("/r?from=bad"))).status, 400);
      assert.equal((await clickRoute.GET(get("/r"))).status, 200);
    });

    await t.test("spend endpoint validates, persists and is exposed by the campaigns list", async () => {
      const campaign = await prisma.socialCampaign.create({ data: { name: "Spring", utmCampaign: "spring", createdById: "admin" } });
      const patch = (body: unknown, id = campaign.id) => spendRoute.PATCH(mutate("/x", "PATCH", body), ids(id));
      assert.equal((await patch({ spend: -1 })).status, 400);
      assert.equal((await patch({ spend: "12" })).status, 400);
      assert.equal((await patch({ spend: 1, extra: true })).status, 400);
      assert.equal((await patch({ spend: 20_000_000 })).status, 400);
      assert.equal((await patch({ spend: 5 }, "missing")).status, 404);
      assert.equal((await patch({ spend: 12.345 })).status, 200);
      const list = await (await campaignsRoute.GET()).json() as { campaigns: Array<{ id: string; spend: string }> };
      assert.equal(Number(list.campaigns.find((item) => item.id === campaign.id)?.spend), 12.35);
    });

    await t.test("insights refresh needs Meta config, then runs and reports", async () => {
      assert.equal((await insightsRoute.POST(mutate("/x", "POST", {}))).status, 503);
      Object.assign(process.env, { META_APP_ID: "app", META_APP_SECRET: "secret", META_GRAPH_VERSION: "v26.0", NEXT_PUBLIC_SITE_URL: origin });
      const response = await insightsRoute.POST(mutate("/x", "POST", {}));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: "OK", collected: 0, skippedMissingPermission: 0, failed: 0, reconnectNeeded: [], stoppedEarly: false });
      for (const key of ["META_APP_ID", "META_APP_SECRET", "META_GRAPH_VERSION", "NEXT_PUBLIC_SITE_URL"]) delete process.env[key];
    });

    await t.test("publishing endpoint: validation, approval workflow and state guards", async () => {
      const act = (id: string, body: unknown) => postRoute.POST(mutate("/x", "POST", body), ids(id));
      assert.equal((await act("x", { action: "explode" })).status, 400);
      assert.equal((await act("x", { action: "reject" })).status, 400, "reject needs a reason");
      assert.equal((await act("x", { action: "schedule", scheduledAt: "tomorrow" })).status, 400);
      assert.equal((await act("missing", { action: "approve" })).status, 409);

      const draft = await makePost("DRAFT", "d1");
      assert.equal((await act(draft.id, { action: "approve" })).status, 409, "drafts cannot be approved");
      assert.equal((await act(draft.id, { action: "submit" })).status, 200);
      assert.equal((await act(draft.id, { action: "approve" })).status, 200);
      assert.equal((await prisma.socialPost.findUniqueOrThrow({ where: { id: draft.id } })).status, "APPROVED");
      assert.equal((await act(draft.id, { action: "approve" })).status, 409, "already approved");
      const future = new Date(Date.now() + 3 * 3600_000).toISOString();
      assert.equal((await act(draft.id, { action: "schedule", scheduledAt: future })).status, 200);
      assert.equal((await act(draft.id, { action: "unschedule" })).status, 200);
      assert.equal((await act(draft.id, { action: "cancel" })).status, 200);
      assert.equal((await act(draft.id, { action: "approve" })).status, 409, "cancelled posts stay cancelled");

      const pending = await makePost("PENDING_APPROVAL", "p1");
      assert.equal((await act(pending.id, { action: "reject", reason: "Wrong image" })).status, 200);
      assert.equal((await prisma.socialPost.findUniqueOrThrow({ where: { id: pending.id } })).status, "REJECTED");

      const events = await (await postRoute.GET(get("/x"), ids(draft.id))).json() as { events: unknown[] };
      assert.ok(events.events.length >= 5, "audit trail is recorded");
      const queue = await (await queueRoute.GET(get("/x?status=REJECTED"))).json() as { posts: Array<{ id: string }> };
      assert.deepEqual(queue.posts.map((post) => post.id), [pending.id]);
    });

    await t.test("publish and retry need Meta config and never publish ineligible posts", async () => {
      const approved = await makePost("APPROVED", "a1");
      const act = (body: unknown, id = approved.id) => postRoute.POST(mutate("/x", "POST", body), ids(id));
      assert.equal((await act({ action: "publish" })).status, 503);
      Object.assign(process.env, { META_APP_ID: "app", META_APP_SECRET: "secret", META_GRAPH_VERSION: "v26.0", NEXT_PUBLIC_SITE_URL: origin });
      const draft = await makePost("DRAFT", "d2");
      assert.equal((await act({ action: "publish" }, draft.id)).status, 409, "drafts are never published");
      await prisma.socialAccount.update({ where: { id: account.id }, data: { status: "NEEDS_ATTENTION" } });
      const blocked = await act({ action: "publish" });
      assert.equal(blocked.status, 409, "unhealthy accounts block publishing");
      assert.equal((await act({ action: "retry" })).status, 409, "unhealthy accounts block retries too");
      assert.equal((await prisma.socialPost.findUniqueOrThrow({ where: { id: approved.id } })).status, "APPROVED");
      await prisma.socialAccount.update({ where: { id: account.id }, data: { status: "ACTIVE" } });
      for (const key of ["META_APP_ID", "META_APP_SECRET", "META_GRAPH_VERSION", "NEXT_PUBLIC_SITE_URL"]) delete process.env[key];
    });

    await t.test("cron endpoints require the secret", async () => {
      for (const route of [cronSocial, cronInsights, cronHealth]) {
        assert.equal((await route.GET(cron())).status, 401, "no header");
        assert.equal((await route.GET(cron("wrong-secret"))).status, 401, "wrong secret");
        assert.equal((await route.GET(cron(`${cronSecret}x`))).status, 401, "near miss");
      }
      delete process.env.CRON_SECRET;
      assert.equal((await cronSocial.GET(cron(""))).status, 401, "unset secret never authorizes");
      assert.equal((await cronSocial.GET(new Request(`${origin}/c`, { headers: { authorization: "Bearer " } }))).status, 401);
      process.env.CRON_SECRET = cronSecret;
    });

    await t.test("cron endpoints report NOT_CONFIGURED, then run cleanly when configured", async () => {
      for (const route of [cronInsights, cronHealth]) {
        const response = await route.GET(cron(cronSecret));
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { status: "NOT_CONFIGURED" });
      }
      // The social cron also runs Social Auto Post and X publishing, so it runs without Meta and reports it.
      const withoutMeta = await cronSocial.GET(cron(cronSecret));
      assert.equal(withoutMeta.status, 200);
      assert.equal((await withoutMeta.json() as { meta: string }).meta, "NOT_CONFIGURED");
      Object.assign(process.env, { META_APP_ID: "app", META_APP_SECRET: "secret", META_GRAPH_VERSION: "v26.0", NEXT_PUBLIC_SITE_URL: origin });
      const social = await cronSocial.GET(cron(cronSecret));
      assert.equal(social.status, 200);
      assert.notEqual((await social.json() as { status?: string }).status, "NOT_CONFIGURED");
      const insights = await cronInsights.GET(cron(cronSecret));
      assert.equal(insights.status, 200);
      assert.equal((await insights.json() as { status: string }).status, "OK");
      assert.equal((await cronHealth.GET(cron(cronSecret))).status, 200);
    });
  } finally {
    await disconnect?.();
    await server.stop();
    await db.close();
    for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  }
});
