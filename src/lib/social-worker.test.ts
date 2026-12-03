import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { MetaApiError, type MetaClient } from "./meta-client";

type Calls = string[];

function fakeClient(calls: Calls, behavior: Partial<Record<keyof MetaClient, () => unknown>> = {}) {
  const run = (name: string, fallback: unknown) => async () => {
    calls.push(name);
    const custom = behavior[name as keyof MetaClient];
    return custom ? custom() : fallback;
  };
  return {
    publishPageText: run("publishPageText", { postId: "page_1" }),
    publishPagePhoto: run("publishPagePhoto", { postId: "page_2" }),
    createInstagramContainer: run("createInstagramContainer", "container_1"),
    instagramContainerStatus: run("status", "FINISHED"),
    publishInstagramContainer: run("publishInstagramContainer", { postId: "ig_1" }),
    getPermalink: run("getPermalink", "https://example.test/permalink")
  } as unknown as MetaClient;
}

const hour = 60 * 60 * 1000;

test("social scheduling and worker", async (t) => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  const oldEnv = { url: process.env.DATABASE_URL, key: process.env.SOCIAL_TOKEN_ENCRYPTION_KEY };
  let disconnect: (() => Promise<void>) | undefined;
  try {
    await db.exec(`
      CREATE TYPE "Role" AS ENUM ('CUSTOMER', 'VENDOR', 'ADMIN', 'AFFILIATE');
      CREATE TYPE "NotificationType" AS ENUM ('ADMIN_MESSAGE');
      CREATE TABLE "User" ("id" text PRIMARY KEY, "role" "Role" NOT NULL, "isActive" boolean NOT NULL);
      CREATE TABLE "Vendor" ("id" text PRIMARY KEY, "userId" text NOT NULL, "slug" text NOT NULL, "isApproved" boolean NOT NULL, "affiliateProgramEnabled" boolean NOT NULL, "affiliateCommissionPercent" numeric NOT NULL);
      CREATE TABLE "Product" ("id" text PRIMARY KEY, "name" text NOT NULL DEFAULT 'Product', "slug" text NOT NULL, "isActive" boolean NOT NULL, "isApproved" boolean NOT NULL, "status" text NOT NULL, "vendorId" text);
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "userId" text NOT NULL);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "productId" text NOT NULL, "vendorId" text, "unitPrice" numeric(12,2) NOT NULL, "quantity" integer NOT NULL);
      CREATE TABLE "SiteSetting" ("key" text PRIMARY KEY, "value" text NOT NULL, "updatedAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "Notification" ("id" text PRIMARY KEY, "userId" text NOT NULL, "orderId" text, "title" text NOT NULL, "message" text NOT NULL, "type" "NotificationType" NOT NULL DEFAULT 'ADMIN_MESSAGE', "isRead" boolean NOT NULL DEFAULT false, "href" text, "createdAt" timestamp NOT NULL DEFAULT now());
      INSERT INTO "User" VALUES ('admin','ADMIN',true);
      INSERT INTO "Product" ("id","slug","isActive","isApproved","status") VALUES ('p1','widget',true,true,'ACTIVE');`);
    for (const migration of ["20261110220000_affiliate_links", "20261110230000_affiliate_attribution", "20261111000000_affiliate_click_events", "20261111070000_social_meta_foundation", "20261111160000_social_publishing", "20261111190000_social_scheduling", "20261111210000_social_analytics"]) {
      await db.exec(await readFile(`prisma/migrations/${migration}/migration.sql`, "utf8"));
    }
    await server.start();
    process.env.DATABASE_URL = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1`;
    process.env.SOCIAL_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    const { prisma } = await import("./prisma");
    disconnect = () => prisma.$disconnect();
    const { encryptSocialToken } = await import("./social-crypto");
    const { accountContext } = await import("./social-connection");
    const posts = await import("./social-posts");
    const worker = await import("./social-worker");
    const { schedulePost, unschedulePost } = posts;

    let fingerprint = "fp-1";
    posts.socialPostDeps.evaluateProduct = (async () => ({
      eligible: true, warnings: [], content: { priceFingerprint: fingerprint }
    })) as unknown as typeof posts.socialPostDeps.evaluateProduct;
    const setSettings = (value: object) => prisma.siteSetting.upsert({ where: { key: "social_media_settings" }, create: { key: "social_media_settings", value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
    const defaults = { enabled: true, maxPostsPerDay: 25, requireReapprovalOnPriceChange: true };
    await setSettings(defaults);

    const connection = await prisma.socialConnection.create({ data: { metaUserId: "meta", connectedById: "admin", tokenCipher: "cipher" } });
    let counter = 0;
    const makeAccount = async (platform: "FACEBOOK_PAGE" | "INSTAGRAM", extra: { status?: "ACTIVE" | "NEEDS_ATTENTION"; isEnabled?: boolean; dailyLimit?: number } = {}) => {
      const externalId = `ext${counter++}`;
      return prisma.socialAccount.create({ data: {
        connectionId: connection.id, platform, externalId, name: `${platform} ${externalId}`,
        isEnabled: true, pageTokenCipher: encryptSocialToken("page-token", accountContext(platform, externalId)), ...extra
      } });
    };
    type MakePost = { status?: "APPROVED" | "SCHEDULED" | "FAILED" | "PUBLISHING" | "PUBLISHED"; productId?: string; media?: string[]; scheduledAt?: Date | null; campaignId?: string; attempts?: number; nextAttemptAt?: Date; lastErrorKind?: string; reservedAt?: Date; externalPostId?: string; publishedAt?: Date };
    const makePost = (accountId: string, o: MakePost = {}) => prisma.socialPost.create({ data: {
      accountId, createdById: "admin", caption: "Caption", status: o.status ?? "APPROVED", mediaUrls: o.media ?? [],
      deduplicationKey: `k:${counter++}`, productId: o.productId ?? null, scheduledAt: o.scheduledAt, campaignId: o.campaignId,
      attempts: o.attempts ?? 0, nextAttemptAt: o.nextAttemptAt, lastErrorKind: o.lastErrorKind, reservedAt: o.reservedAt,
      externalPostId: o.externalPostId, publishedAt: o.publishedAt,
      snapshot: o.productId ? { productId: o.productId, priceFingerprint: "fp-1" } : { productId: null }
    } });
    const makeCampaign = (extra: { status?: "ACTIVE" | "ENDED"; startsAt?: Date; endsAt?: Date } = {}) =>
      prisma.socialCampaign.create({ data: { name: "C", utmCampaign: `c${counter++}`, createdById: "admin", status: "ACTIVE", ...extra } });
    const get = (id: string) => prisma.socialPost.findUniqueOrThrow({ where: { id } });
    const events = async (id: string) => (await prisma.socialPostEvent.findMany({ where: { postId: id }, orderBy: { createdAt: "asc" } })).map((event) => event.type);
    const future = (ms: number) => new Date(Date.now() + ms);
    const image = ["https://shop.example.test/api/social/image/p1?v=fp-1"];
    const run = (calls: Calls, behavior = {}, options: Parameters<typeof worker.runSocialWorker>[2] = {}) =>
      worker.runSocialWorker(prisma, fakeClient(calls, behavior), { sleep: async () => undefined, ...options });
    const farFuture = () => ({ now: () => future(30 * 24 * hour) });

    await t.test("schedule and unschedule follow the status workflow", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id);
      const at = future(2 * hour);
      assert.deepEqual(await schedulePost(prisma, post.id, "admin", at), { ok: true, status: "SCHEDULED" });
      assert.equal((await get(post.id)).scheduledAt?.getTime(), at.getTime());
      const later = future(3 * hour);
      assert.equal((await schedulePost(prisma, post.id, "admin", later)).ok, true);
      assert.equal((await get(post.id)).scheduledAt?.getTime(), later.getTime());
      assert.deepEqual(await unschedulePost(prisma, post.id, "admin"), { ok: true, status: "APPROVED" });
      assert.equal((await get(post.id)).scheduledAt, null);
      assert.equal((await unschedulePost(prisma, post.id, "admin")).ok, false);
      assert.deepEqual(await events(post.id), ["SCHEDULED", "RESCHEDULED", "UNSCHEDULED"]);
      const draft = await prisma.socialPost.create({ data: { accountId: fb.id, createdById: "admin", caption: "x", status: "DRAFT", deduplicationKey: "d1", snapshot: {} } });
      assert.equal((await schedulePost(prisma, draft.id, "admin", at)).ok, false, "unapproved posts cannot be scheduled");
    });

    await t.test("schedule rejects bad times, unhealthy accounts and campaign windows", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id);
      assert.equal((await schedulePost(prisma, post.id, "admin", new Date(Date.now() - hour))).ok, false);
      assert.equal((await schedulePost(prisma, post.id, "admin", future(30_000))).ok, false);
      assert.equal((await schedulePost(prisma, post.id, "admin", future(100 * 24 * hour))).ok, false);
      assert.equal((await schedulePost(prisma, post.id, "admin", new Date("nope"))).ok, false);

      const sick = await makeAccount("FACEBOOK_PAGE", { status: "NEEDS_ATTENTION" });
      assert.equal((await schedulePost(prisma, (await makePost(sick.id)).id, "admin", future(2 * hour))).ok, false);
      const off = await makeAccount("FACEBOOK_PAGE", { isEnabled: false });
      assert.equal((await schedulePost(prisma, (await makePost(off.id)).id, "admin", future(2 * hour))).ok, false);

      const campaign = await makeCampaign({ startsAt: future(24 * hour), endsAt: future(48 * hour) });
      const inCampaign = await makePost(fb.id, { campaignId: campaign.id });
      assert.equal((await schedulePost(prisma, inCampaign.id, "admin", future(2 * hour))).ok, false, "before window");
      assert.equal((await schedulePost(prisma, inCampaign.id, "admin", future(72 * hour))).ok, false, "after window");
      assert.equal((await schedulePost(prisma, inCampaign.id, "admin", future(30 * hour))).ok, true, "inside window");
    });

    await t.test("schedule blocks on a price change and sends the post back to draft", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { productId: "p1" });
      fingerprint = "fp-2";
      const result = await schedulePost(prisma, post.id, "admin", future(2 * hour));
      assert.equal(result.ok, false);
      assert.equal((await get(post.id)).status, "DRAFT");
      fingerprint = "fp-1";
    });

    await t.test("schedule reserves daily slots", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE", { dailyLimit: 2 });
      const at = future(5 * 24 * hour);
      const [a, b, c] = [await makePost(fb.id), await makePost(fb.id), await makePost(fb.id)];
      assert.equal((await schedulePost(prisma, a.id, "admin", at)).ok, true);
      assert.equal((await schedulePost(prisma, b.id, "admin", at)).ok, true);
      assert.equal((await schedulePost(prisma, c.id, "admin", at)).ok, false);
      assert.equal((await schedulePost(prisma, c.id, "admin", future(6 * 24 * hour))).ok, true, "next day is free");
      assert.equal((await schedulePost(prisma, a.id, "admin", at)).ok, true, "rescheduling does not count itself");
    });

    await t.test("worker publishes due posts only, on Facebook and Instagram", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const ig = await makeAccount("INSTAGRAM");
      const dueFb = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(-10 * 60_000) });
      const dueIg = await makePost(ig.id, { status: "SCHEDULED", scheduledAt: future(-5 * 60_000), media: image });
      const notDue = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(2 * hour) });
      const approved = await makePost(fb.id);
      const calls: Calls = [];
      const report = await run(calls);
      assert.equal(report.status, "OK");
      assert.equal(report.published, 2);
      assert.equal((await get(dueFb.id)).status, "PUBLISHED");
      assert.equal((await get(dueIg.id)).status, "PUBLISHED");
      assert.equal((await get(dueIg.id)).externalPostId, "ig_1");
      assert.equal((await get(notDue.id)).status, "SCHEDULED");
      assert.equal((await get(approved.id)).status, "APPROVED");
      assert.deepEqual(await events(dueFb.id), ["PUBLISH_STARTED", "PUBLISHED"]);
    });

    await t.test("lease blocks overlapping workers and expired leases are taken over", async () => {
      const name = "lease-test";
      assert.equal(await worker.acquireLease(prisma, name, "a", 60_000), true);
      assert.equal(await worker.acquireLease(prisma, name, "b", 60_000), false);
      assert.equal(await worker.renewLease(prisma, name, "b", 60_000), false);
      assert.equal(await worker.renewLease(prisma, name, "a", 60_000), true);
      assert.equal(await worker.acquireLease(prisma, name, "b", 60_000, future(2 * hour)), true, "expired lease");
      assert.equal(await worker.renewLease(prisma, name, "a", 60_000), false);
      await worker.releaseLease(prisma, name, "b");
      assert.equal(await worker.acquireLease(prisma, name, "c", 60_000), true);

      await worker.acquireLease(prisma, worker.socialWorkerName, "other", 60_000);
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(-60_000) });
      const calls: Calls = [];
      assert.equal((await run(calls)).status, "LOCKED");
      assert.deepEqual(calls, []);
      assert.equal((await get(post.id)).status, "SCHEDULED");
      await worker.releaseLease(prisma, worker.socialWorkerName, "other");
      await prisma.socialPost.update({ where: { id: post.id }, data: { status: "CANCELLED" } });
    });

    await t.test("concurrent workers never double publish", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(-60_000) });
      const calls: Calls = [];
      const reports = await Promise.all([run(calls), run(calls), run(calls)]);
      assert.equal(reports.reduce((sum, report) => sum + report.published, 0), 1);
      assert.equal(calls.filter((call) => call === "publishPageText").length, 1);
      assert.equal((await get(post.id)).status, "PUBLISHED");
    });

    await t.test("deferred posts stay scheduled: daily limit and switched-off settings", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE", { dailyLimit: 1 });
      await makePost(fb.id, { status: "PUBLISHED", publishedAt: new Date(), externalPostId: "x", scheduledAt: null });
      const post = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(-60_000) });
      const calls: Calls = [];
      const report = await run(calls);
      assert.equal(report.deferred >= 1, true);
      assert.equal((await get(post.id)).status, "SCHEDULED");
      assert.ok(!calls.includes("publishPageText"));

      await setSettings({ ...defaults, enabled: false });
      assert.equal((await run(calls)).status, "DISABLED");
      assert.equal((await get(post.id)).status, "SCHEDULED");
      await setSettings(defaults);
      await prisma.socialPost.update({ where: { id: post.id }, data: { status: "CANCELLED" } });
    });

    await t.test("health checks: disabled and NEEDS_ATTENTION accounts are not published", async () => {
      const sick = await makeAccount("FACEBOOK_PAGE", { status: "NEEDS_ATTENTION" });
      const off = await makeAccount("INSTAGRAM", { isEnabled: false });
      const a = await makePost(sick.id, { status: "SCHEDULED", scheduledAt: future(-60_000) });
      const b = await makePost(off.id, { status: "SCHEDULED", scheduledAt: future(-60_000), media: image });
      const calls: Calls = [];
      await run(calls);
      assert.deepEqual(calls, []);
      assert.equal((await get(a.id)).status, "SCHEDULED");
      assert.equal((await get(b.id)).status, "SCHEDULED");
      await prisma.socialPost.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { status: "CANCELLED" } });
    });

    await t.test("late posts are released to APPROVED, ended campaigns release the post", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const late = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(-8 * hour) });
      const campaign = await makeCampaign({ status: "ENDED" });
      const ended = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(-60_000), campaignId: campaign.id });
      const calls: Calls = [];
      const report = await run(calls);
      assert.equal(report.released, 2);
      assert.deepEqual(calls, []);
      for (const id of [late.id, ended.id]) {
        const saved = await get(id);
        assert.equal(saved.status, "APPROVED");
        assert.equal(saved.scheduledAt, null);
      }
      assert.ok((await events(late.id)).includes("SCHEDULE_MISSED"));
      assert.ok((await events(ended.id)).includes("SCHEDULE_BLOCKED"));
    });

    await t.test("price change after scheduling blocks the worker and requires re-approval", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(-60_000), productId: "p1" });
      fingerprint = "fp-9";
      const calls: Calls = [];
      await run(calls);
      fingerprint = "fp-1";
      assert.deepEqual(calls, []);
      const saved = await get(post.id);
      assert.equal(saved.status, "DRAFT");
      assert.equal(saved.scheduledAt, null);
    });

    await t.test("safe retries: transient failures back off and stop after three attempts", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(-60_000) });
      const boom = { publishPageText: () => { throw new MetaApiError("temporary", 500, 2); } };
      const calls: Calls = [];
      assert.equal((await run(calls, boom)).failed, 1);
      let saved = await get(post.id);
      assert.equal(saved.status, "FAILED");
      assert.equal(saved.lastErrorKind, "TRANSIENT");
      assert.ok(saved.nextAttemptAt && saved.nextAttemptAt.getTime() > Date.now());
      assert.equal((await run(calls, boom)).failed, 0, "not due yet");

      for (const expected of [2, 3]) {
        const report = await run(calls, boom, farFuture());
        assert.equal(report.failed, 1);
        saved = await get(post.id);
        assert.equal(saved.attempts, expected);
        await prisma.socialPost.update({ where: { id: post.id }, data: { nextAttemptAt: future(-60_000) } });
      }
      const before = calls.length;
      await run(calls, boom, farFuture());
      assert.equal(calls.length, before, "attempt cap reached");

      const retryOk = await makePost(fb.id, { status: "FAILED", attempts: 1, lastErrorKind: "RATE_LIMIT", nextAttemptAt: future(-60_000) });
      assert.equal((await run([])).published, 1);
      assert.equal((await get(retryOk.id)).status, "PUBLISHED");
    });

    await t.test("permanent and unknown failures are never auto-retried", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const permanent = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(-60_000) });
      await run([], { publishPageText: () => { throw new MetaApiError("Bad caption", 400, 100); } });
      const saved = await get(permanent.id);
      assert.equal(saved.status, "FAILED");
      assert.equal(saved.nextAttemptAt, null);
      const calls: Calls = [];
      await run(calls, {}, farFuture());
      assert.deepEqual(calls, []);

      const unknown = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(-60_000) });
      await run([], { publishPageText: () => { throw new MetaApiError("timeout", 0, undefined, undefined, true); } });
      assert.equal((await get(unknown.id)).status, "UNKNOWN");
      await run(calls, {}, farFuture());
      assert.deepEqual(calls, []);
    });

    await t.test("reconciliation: stale PUBLISHING with id becomes PUBLISHED, without id becomes UNKNOWN, permalinks backfill", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const old = future(-2 * hour);
      const withId = await makePost(fb.id, { status: "PUBLISHING", reservedAt: old, externalPostId: "fb_live" });
      const withoutId = await makePost(fb.id, { status: "PUBLISHING", reservedAt: old });
      const fresh = await makePost(fb.id, { status: "PUBLISHING", reservedAt: new Date() });
      const noLink = await makePost(fb.id, { status: "PUBLISHED", publishedAt: new Date(), externalPostId: "fb_2" });
      const report = await run([]);
      assert.equal(report.recovered, 2);
      assert.equal((await get(withId.id)).status, "PUBLISHED");
      assert.equal((await get(withoutId.id)).status, "UNKNOWN");
      assert.equal((await get(fresh.id)).status, "PUBLISHING");
      assert.equal((await get(noLink.id)).permalink, "https://example.test/permalink");
      assert.ok((await events(withId.id)).includes("RECONCILED_PUBLISHED"));
    });

    await t.test("a cancelled scheduled post is never published", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { status: "SCHEDULED", scheduledAt: future(-60_000) });
      await posts.cancelPost(prisma, post.id, "admin");
      const calls: Calls = [];
      await run(calls);
      assert.deepEqual(calls, []);
      assert.equal((await get(post.id)).status, "CANCELLED");
    });
  } finally {
    await disconnect?.();
    await server.stop();
    await db.close();
    if (oldEnv.url === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldEnv.url;
    if (oldEnv.key === undefined) delete process.env.SOCIAL_TOKEN_ENCRYPTION_KEY; else process.env.SOCIAL_TOKEN_ENCRYPTION_KEY = oldEnv.key;
  }
});
