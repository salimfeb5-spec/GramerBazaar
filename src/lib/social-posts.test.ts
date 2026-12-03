import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { MetaApiError, type MetaClient } from "./meta-client";
import { classifyPublishError } from "./social-publish-errors";
import { canTransition, postTransitions } from "./social-workflow";

type Calls = string[];

function fakeClient(calls: Calls, behavior: Partial<Record<keyof MetaClient, () => unknown>> = {}) {
  const run = (name: string, fallback: unknown) => async () => {
    calls.push(name);
    const custom = behavior[name as keyof MetaClient];
    return custom ? custom() : fallback;
  };
  let polls = 0;
  return {
    publishPageText: run("publishPageText", { postId: "page_1" }),
    publishPagePhoto: run("publishPagePhoto", { postId: "page_2" }),
    createInstagramContainer: run("createInstagramContainer", "container_1"),
    instagramContainerStatus: async () => { calls.push("status"); return behavior.instagramContainerStatus ? behavior.instagramContainerStatus() : (polls++ < 1 ? "IN_PROGRESS" : "FINISHED"); },
    publishInstagramContainer: run("publishInstagramContainer", { postId: "ig_1" }),
    getPermalink: run("getPermalink", "https://example.test/permalink")
  } as unknown as MetaClient;
}

test("classifyPublishError separates reconnect, rate limit, transient, permanent and ambiguous", () => {
  assert.equal(classifyPublishError(new MetaApiError("x", 400, 190)).kind, "RECONNECT");
  assert.equal(classifyPublishError(new MetaApiError("x", 400, 200)).kind, "RECONNECT");
  assert.equal(classifyPublishError(new MetaApiError("x", 400, 4)).kind, "RATE_LIMIT");
  assert.equal(classifyPublishError(new MetaApiError("x", 500, 2)).kind, "TRANSIENT");
  assert.equal(classifyPublishError(new MetaApiError("x", 400, 100, 2207027)).kind, "TRANSIENT");
  assert.equal(classifyPublishError(new MetaApiError("x", 400, 100)).kind, "PERMANENT");
  assert.equal(classifyPublishError(new MetaApiError("x", 0, undefined, undefined, true)).kind, "AMBIGUOUS");
  assert.equal(classifyPublishError(new Error("boom")).kind, "PERMANENT");
});

test("workflow transitions follow the approval flow and terminal states stay terminal", () => {
  assert.ok(canTransition("DRAFT", "PENDING_APPROVAL"));
  assert.ok(canTransition("PENDING_APPROVAL", "APPROVED"));
  assert.ok(canTransition("PENDING_APPROVAL", "REJECTED"));
  assert.ok(canTransition("APPROVED", "PUBLISHING"));
  assert.ok(canTransition("PUBLISHING", "PUBLISHED"));
  assert.ok(!canTransition("DRAFT", "APPROVED"));
  assert.ok(!canTransition("DRAFT", "PUBLISHING"));
  assert.ok(!canTransition("PENDING_APPROVAL", "PUBLISHING"));
  assert.ok(!canTransition("REJECTED", "APPROVED"));
  for (const terminal of ["PUBLISHED", "CANCELLED", "REJECTED"] as const) assert.deepEqual(postTransitions[terminal], []);
});

test("social posts: approval, publishing, failure recovery and duplicate protection", async (t) => {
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
      INSERT INTO "User" VALUES ('admin','ADMIN',true), ('admin2','ADMIN',true);
      INSERT INTO "Product" ("id","slug","isActive","isApproved","status") VALUES ('p1','widget',true,true,'ACTIVE'), ('p2','gadget',true,true,'ACTIVE');`);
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
    const { submitPost, approvePost, rejectPost, cancelPost, publishPost, recoverStalePublishing } = posts;

    let fingerprint = "fp-1";
    posts.socialPostDeps.evaluateProduct = (async () => ({
      eligible: true, warnings: [], content: { priceFingerprint: fingerprint }
    })) as unknown as typeof posts.socialPostDeps.evaluateProduct;
    const setSettings = (value: object) => prisma.siteSetting.upsert({ where: { key: "social_media_settings" }, create: { key: "social_media_settings", value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
    await setSettings({ enabled: true, maxPostsPerDay: 25, requireReapprovalOnPriceChange: true });

    const connection = await prisma.socialConnection.create({ data: { metaUserId: "meta", connectedById: "admin", tokenCipher: "cipher" } });
    let counter = 0;
    const makeAccount = async (platform: "FACEBOOK_PAGE" | "INSTAGRAM", extra: { status?: "ACTIVE" | "NEEDS_ATTENTION"; isEnabled?: boolean; dailyLimit?: number } = {}) => {
      const externalId = `ext${counter++}`;
      return prisma.socialAccount.create({ data: {
        connectionId: connection.id, platform, externalId, name: `${platform} ${externalId}`,
        isEnabled: true, pageTokenCipher: encryptSocialToken("page-token", accountContext(platform, externalId)), ...extra
      } });
    };
    const makePost = (accountId: string, options: { status?: "DRAFT" | "APPROVED" | "PENDING_APPROVAL" | "CANCELLED" | "PUBLISHING"; productId?: string | null; media?: string[]; caption?: string; reservedAt?: Date } = {}) => {
      const productId = options.productId ?? null;
      return prisma.socialPost.create({ data: {
        accountId, createdById: "admin", caption: options.caption ?? "Fresh caption", status: options.status ?? "DRAFT", mediaUrls: options.media ?? [],
        deduplicationKey: `draft:${counter++}`, productId, reservedAt: options.reservedAt,
        snapshot: productId ? { productId, priceFingerprint: "fp-1" } : { productId: null }
      } });
    };
    const statusOf = async (id: string) => (await prisma.socialPost.findUniqueOrThrow({ where: { id } })).status;
    const eventTypes = async (id: string) => (await prisma.socialPostEvent.findMany({ where: { postId: id }, orderBy: { createdAt: "asc" } })).map((event) => event.type);
    const image = ["https://shop.example.test/api/social/image/p1?v=fp-1"];

    await t.test("approval workflow: submit, approve, reject needs a reason, audit trail", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id);
      assert.equal((await approvePost(prisma, post.id, "admin")).ok, false);
      assert.deepEqual(await submitPost(prisma, post.id, "admin"), { ok: true, status: "PENDING_APPROVAL" });
      assert.equal((await submitPost(prisma, post.id, "admin")).ok, false);
      assert.deepEqual(await approvePost(prisma, post.id, "admin2"), { ok: true, status: "APPROVED" });
      assert.deepEqual(await eventTypes(post.id), ["SUBMITTED", "APPROVED"]);
      const approvals = await prisma.socialPostApproval.findMany({ where: { postId: post.id }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(approvals.map((row) => row.action), ["SUBMIT", "APPROVE"]);

      const rejected = await makePost(fb.id, { status: "PENDING_APPROVAL" });
      assert.equal((await rejectPost(prisma, rejected.id, "admin", "  ")).ok, false);
      assert.deepEqual(await rejectPost(prisma, rejected.id, "admin", "Wrong tone"), { ok: true, status: "REJECTED" });
      assert.equal((await approvePost(prisma, rejected.id, "admin")).ok, false);
      assert.equal((await prisma.socialPostApproval.findFirstOrThrow({ where: { postId: rejected.id } })).reason, "Wrong tone");

      const empty = await makePost(fb.id, { caption: " " });
      assert.equal((await submitPost(prisma, empty.id, "admin")).ok, false);
      const igAccount = await makeAccount("INSTAGRAM");
      assert.equal((await submitPost(prisma, (await makePost(igAccount.id)).id, "admin")).ok, false, "Instagram needs an image");
    });

    await t.test("publish now: Facebook text and photo store id, permalink and timestamp", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const calls: Calls = [];
      const text = await makePost(fb.id, { status: "APPROVED" });
      const result = await publishPost(prisma, fakeClient(calls), text.id, "admin");
      assert.deepEqual(result, { ok: true, status: "PUBLISHED", permalink: "https://example.test/permalink" });
      const saved = await prisma.socialPost.findUniqueOrThrow({ where: { id: text.id } });
      assert.equal(saved.externalPostId, "page_1");
      assert.equal(saved.permalink, "https://example.test/permalink");
      assert.ok(saved.publishedAt);
      assert.equal(saved.attempts, 1);
      assert.deepEqual(await eventTypes(text.id), ["PUBLISH_STARTED", "PUBLISHED"]);

      const photo = await makePost(fb.id, { status: "APPROVED", media: image });
      await publishPost(prisma, fakeClient(calls), photo.id, "admin");
      assert.ok(calls.includes("publishPagePhoto"));
      assert.equal((await prisma.socialPost.findUniqueOrThrow({ where: { id: photo.id } })).externalPostId, "page_2");
    });

    await t.test("Instagram publishes through a container and waits until it is ready", async () => {
      const ig = await makeAccount("INSTAGRAM");
      const calls: Calls = [];
      const post = await makePost(ig.id, { status: "APPROVED", media: image });
      const result = await publishPost(prisma, fakeClient(calls), post.id, "admin", { sleep: async () => undefined });
      assert.equal(result.ok, true);
      assert.deepEqual(calls, ["createInstagramContainer", "status", "status", "publishInstagramContainer", "getPermalink"]);
      assert.equal((await prisma.socialPost.findUniqueOrThrow({ where: { id: post.id } })).externalPostId, "ig_1");
    });

    await t.test("missing permalink does not undo a successful publish", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { status: "APPROVED" });
      const result = await publishPost(prisma, fakeClient([], { getPermalink: () => { throw new MetaApiError("no", 400, 100); } }), post.id, "admin");
      assert.deepEqual(result, { ok: true, status: "PUBLISHED", permalink: null });
    });

    await t.test("failure recovery: FAILED then retry succeeds; Instagram reuses the container", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { status: "APPROVED" });
      const failed = await publishPost(prisma, fakeClient([], { publishPageText: () => { throw new MetaApiError("Bad caption", 400, 100); } }), post.id, "admin");
      assert.equal(failed.ok, false);
      assert.equal(await statusOf(post.id), "FAILED");
      assert.match((await prisma.socialPost.findUniqueOrThrow({ where: { id: post.id } })).lastError ?? "", /Meta rejected the post/);
      const retried = await publishPost(prisma, fakeClient([]), post.id, "admin");
      assert.equal(retried.ok, true);
      const saved = await prisma.socialPost.findUniqueOrThrow({ where: { id: post.id } });
      assert.equal(saved.status, "PUBLISHED");
      assert.equal(saved.attempts, 2);
      assert.equal(saved.lastError, null);
      assert.deepEqual(await eventTypes(post.id), ["PUBLISH_STARTED", "PUBLISH_FAILED", "RETRY_STARTED", "PUBLISHED"]);

      const ig = await makeAccount("INSTAGRAM");
      const igPost = await makePost(ig.id, { status: "APPROVED", media: image });
      await publishPost(prisma, fakeClient([], { publishInstagramContainer: () => { throw new MetaApiError("Media not ready", 400, 100); } }), igPost.id, "admin", { sleep: async () => undefined });
      assert.equal(await statusOf(igPost.id), "FAILED");
      const calls: Calls = [];
      await publishPost(prisma, fakeClient(calls), igPost.id, "admin", { sleep: async () => undefined });
      assert.ok(!calls.includes("createInstagramContainer"));
      assert.equal(await statusOf(igPost.id), "PUBLISHED");
    });

    await t.test("ambiguous publish becomes UNKNOWN and needs confirmation before retry", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { status: "APPROVED" });
      const unknown = await publishPost(prisma, fakeClient([], { publishPageText: () => { throw new MetaApiError("timeout", 0, undefined, undefined, true); } }), post.id, "admin");
      assert.equal(unknown.ok === false && unknown.status, "UNKNOWN");
      const calls: Calls = [];
      assert.equal((await publishPost(prisma, fakeClient(calls), post.id, "admin")).ok, false);
      assert.deepEqual(calls, []);
      assert.equal((await publishPost(prisma, fakeClient(calls), post.id, "admin", { confirmNotPosted: true })).ok, true);
      assert.equal(await statusOf(post.id), "PUBLISHED");

      const ig = await makeAccount("INSTAGRAM");
      const igPost = await makePost(ig.id, { status: "APPROVED", media: image });
      await publishPost(prisma, fakeClient([], { createInstagramContainer: () => { throw new MetaApiError("timeout", 0, undefined, undefined, true); } }), igPost.id, "admin");
      assert.equal(await statusOf(igPost.id), "FAILED", "nothing was published yet, so a retry is safe");
    });

    await t.test("expired token marks the account NEEDS_ATTENTION, expires the connection and notifies admins", async () => {
      const own = await prisma.socialConnection.create({ data: { metaUserId: "meta2", connectedById: "admin", tokenCipher: "cipher" } });
      const externalId = `ext${counter++}`;
      const account = await prisma.socialAccount.create({ data: { connectionId: own.id, platform: "FACEBOOK_PAGE", externalId, name: "Own", isEnabled: true, pageTokenCipher: encryptSocialToken("t", accountContext("FACEBOOK_PAGE", externalId)) } });
      const post = await makePost(account.id, { status: "APPROVED" });
      const result = await publishPost(prisma, fakeClient([], { publishPageText: () => { throw new MetaApiError("Token expired", 400, 190); } }), post.id, "admin");
      assert.equal(result.ok, false);
      assert.equal((await prisma.socialAccount.findUniqueOrThrow({ where: { id: account.id } })).status, "NEEDS_ATTENTION");
      assert.equal((await prisma.socialConnection.findUniqueOrThrow({ where: { id: own.id } })).status, "EXPIRED");
      assert.equal(await prisma.notification.count({ where: { title: "Social account needs attention" } }), 2);
      const calls: Calls = [];
      assert.equal((await publishPost(prisma, fakeClient(calls), post.id, "admin")).ok, false);
      assert.deepEqual(calls, []);
    });

    await t.test("duplicate protection: concurrent publish, repeat publish and same product", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { status: "APPROVED" });
      const calls: Calls = [];
      const results = await Promise.all([publishPost(prisma, fakeClient(calls), post.id, "admin"), publishPost(prisma, fakeClient(calls), post.id, "admin")]);
      assert.equal(results.filter((result) => result.ok).length, 1);
      assert.equal(calls.filter((call) => call === "publishPageText").length, 1);
      const again = await publishPost(prisma, fakeClient(calls), post.id, "admin");
      assert.equal(again.ok, false);
      assert.equal(calls.filter((call) => call === "publishPageText").length, 1);

      const first = await makePost(fb.id, { status: "APPROVED", productId: "p1" });
      const second = await makePost(fb.id, { status: "APPROVED", productId: "p1" });
      assert.equal((await publishPost(prisma, fakeClient([]), first.id, "admin")).ok, true);
      const blocked = await publishPost(prisma, fakeClient(calls), second.id, "admin");
      assert.equal(blocked.ok, false);
      assert.equal(await statusOf(second.id), "APPROVED");
      const other = await makeAccount("FACEBOOK_PAGE");
      assert.equal((await publishPost(prisma, fakeClient([]), (await makePost(other.id, { status: "APPROVED", productId: "p1" })).id, "admin")).ok, true);
    });

    await t.test("safety: cancelled posts, disabled and NEEDS_ATTENTION accounts, master switch and daily limit never reach Meta", async () => {
      const calls: Calls = [];
      const client = fakeClient(calls);
      const fb = await makeAccount("FACEBOOK_PAGE");
      const cancelled = await makePost(fb.id, { status: "APPROVED" });
      assert.deepEqual(await cancelPost(prisma, cancelled.id, "admin"), { ok: true, status: "CANCELLED" });
      assert.equal((await publishPost(prisma, client, cancelled.id, "admin")).ok, false);
      assert.equal((await cancelPost(prisma, cancelled.id, "admin")).ok, false);
      assert.equal((await publishPost(prisma, client, (await makePost(fb.id)).id, "admin")).ok, false, "drafts are not publishable");
      assert.equal((await publishPost(prisma, client, (await makePost(fb.id, { status: "PENDING_APPROVAL" })).id, "admin")).ok, false);

      const disabled = await makeAccount("FACEBOOK_PAGE", { isEnabled: false });
      assert.equal((await publishPost(prisma, client, (await makePost(disabled.id, { status: "APPROVED" })).id, "admin")).ok, false);
      const attention = await makeAccount("FACEBOOK_PAGE", { status: "NEEDS_ATTENTION" });
      assert.equal((await publishPost(prisma, client, (await makePost(attention.id, { status: "APPROVED" })).id, "admin")).ok, false);
      assert.equal((await submitPost(prisma, (await makePost(attention.id)).id, "admin")).ok, false);

      await setSettings({ enabled: false, maxPostsPerDay: 25, requireReapprovalOnPriceChange: true });
      assert.equal((await publishPost(prisma, client, (await makePost(fb.id, { status: "APPROVED" })).id, "admin")).ok, false);
      await setSettings({ enabled: true, maxPostsPerDay: 25, requireReapprovalOnPriceChange: true });

      const limited = await makeAccount("FACEBOOK_PAGE", { dailyLimit: 1 });
      assert.equal((await publishPost(prisma, fakeClient([]), (await makePost(limited.id, { status: "APPROVED" })).id, "admin")).ok, true);
      const over = await publishPost(prisma, client, (await makePost(limited.id, { status: "APPROVED" })).id, "admin");
      assert.equal(over.ok === false && /daily limit/.test(over.error), true);
      assert.deepEqual(calls, []);
    });

    await t.test("price change blocks publishing, sends the post back to DRAFT and records re-approval", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { status: "APPROVED", productId: "p2" });
      fingerprint = "fp-2";
      const calls: Calls = [];
      const result = await publishPost(prisma, fakeClient(calls), post.id, "admin");
      assert.equal(result.ok, false);
      assert.deepEqual(calls, []);
      assert.equal(await statusOf(post.id), "DRAFT");
      assert.ok((await eventTypes(post.id)).includes("REAPPROVAL_REQUIRED"));
      assert.equal((await prisma.socialPostApproval.findFirstOrThrow({ where: { postId: post.id } })).action, "REQUIRE_REAPPROVAL");
      assert.equal((await submitPost(prisma, post.id, "admin")).ok, false, "a stale draft cannot be resubmitted");

      const pending = await makePost(fb.id, { status: "PENDING_APPROVAL", productId: "p2" });
      assert.equal((await approvePost(prisma, pending.id, "admin")).ok, false, "approval re-checks the price");
      fingerprint = "fp-1";
    });

    await t.test("product no longer eligible blocks publishing", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const post = await makePost(fb.id, { status: "APPROVED", productId: "p2" });
      const original = posts.socialPostDeps.evaluateProduct;
      posts.socialPostDeps.evaluateProduct = (async () => ({ eligible: false, reasons: ["The product is out of stock."] })) as unknown as typeof original;
      const calls: Calls = [];
      const result = await publishPost(prisma, fakeClient(calls), post.id, "admin");
      posts.socialPostDeps.evaluateProduct = original;
      assert.equal(result.ok === false && /out of stock/.test(result.error), true);
      assert.deepEqual(calls, []);
      assert.equal(await statusOf(post.id), "DRAFT");
    });

    await t.test("stale PUBLISHING reservations become UNKNOWN", async () => {
      const fb = await makeAccount("FACEBOOK_PAGE");
      const old = await makePost(fb.id, { status: "PUBLISHING", reservedAt: new Date(Date.now() - 3600_000) });
      const fresh = await makePost(fb.id, { status: "PUBLISHING", reservedAt: new Date() });
      assert.equal(await recoverStalePublishing(prisma), 1);
      assert.equal(await statusOf(old.id), "UNKNOWN");
      assert.equal(await statusOf(fresh.id), "PUBLISHING");
    });
  } finally {
    await disconnect?.();
    await server.stop();
    await db.close();
    if (oldEnv.url === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldEnv.url;
    if (oldEnv.key === undefined) delete process.env.SOCIAL_TOKEN_ENCRYPTION_KEY;
    else process.env.SOCIAL_TOKEN_ENCRYPTION_KEY = oldEnv.key;
  }
});
