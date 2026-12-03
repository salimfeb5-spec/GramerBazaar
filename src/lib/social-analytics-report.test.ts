import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { MetaApiError, type MetaClient } from "./meta-client";
import { roiFor } from "./social-report";

const hour = 60 * 60 * 1000;
const day = 24 * hour;

test("roiFor: no spend gives no ROI, spend gives contribution over spend", () => {
  assert.deepEqual(roiFor(10, 0), { spend: 0, netContribution: 10, roi: null });
  assert.deepEqual(roiFor(30, 20), { spend: 20, netContribution: 10, roi: 0.5 });
  assert.equal(roiFor(5, 20).roi, -0.75);
});

test("social analytics: report and insights collection", async (t) => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  const oldEnv = { url: process.env.DATABASE_URL, key: process.env.SOCIAL_TOKEN_ENCRYPTION_KEY };
  let disconnect: (() => Promise<void>) | undefined;
  try {
    await db.exec(`
      CREATE TYPE "Role" AS ENUM ('CUSTOMER', 'VENDOR', 'ADMIN', 'AFFILIATE');
      CREATE TABLE "User" ("id" text PRIMARY KEY, "role" "Role" NOT NULL, "isActive" boolean NOT NULL);
      CREATE TABLE "Vendor" ("id" text PRIMARY KEY, "userId" text NOT NULL, "slug" text NOT NULL, "isApproved" boolean NOT NULL, "affiliateProgramEnabled" boolean NOT NULL, "affiliateCommissionPercent" numeric NOT NULL);
      CREATE TABLE "Product" ("id" text PRIMARY KEY, "name" text NOT NULL DEFAULT 'Product', "slug" text NOT NULL, "isActive" boolean NOT NULL, "isApproved" boolean NOT NULL, "status" text NOT NULL, "vendorId" text);
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "userId" text NOT NULL);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "productId" text NOT NULL, "vendorId" text, "unitPrice" numeric(12,2) NOT NULL, "quantity" integer NOT NULL, "marketplaceFee" numeric(12,2) NOT NULL DEFAULT 0);
      CREATE TABLE "SiteSetting" ("key" text PRIMARY KEY, "value" text NOT NULL, "updatedAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "AffiliateEarning" ("id" text PRIMARY KEY, "orderItemId" text NOT NULL UNIQUE, "affiliateId" text NOT NULL, "amount" numeric(12,2) NOT NULL, "reversedAmount" numeric(12,2) NOT NULL DEFAULT 0, "status" text NOT NULL DEFAULT 'PENDING', "createdAt" timestamp NOT NULL DEFAULT now(), "updatedAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "ReturnCase" ("id" text PRIMARY KEY, "orderItemId" text NOT NULL);
      CREATE TABLE "StripeRefundRecord" ("id" text PRIMARY KEY, "caseId" text NOT NULL, "amount" numeric(12,2) NOT NULL, "status" text NOT NULL);
      INSERT INTO "User" VALUES ('admin','ADMIN',true), ('aff1','AFFILIATE',true), ('cust','CUSTOMER',true);
      INSERT INTO "Product" ("id","name","slug","isActive","isApproved","status") VALUES ('p1','Widget','widget',true,true,'ACTIVE');
      INSERT INTO "Order" VALUES ('o1','cust');
      INSERT INTO "OrderItem" VALUES
        ('i1','o1','p1',NULL,100.00,1,5.00), ('i2','o1','p1',NULL,50.00,1,2.50), ('i3','o1','p1',NULL,20.00,1,1.00), ('i4','o1','p1',NULL,40.00,1,2.00);
      INSERT INTO "AffiliateEarning" ("id","orderItemId","affiliateId","amount","reversedAmount") VALUES ('e2','i2','aff1',5.00,2.00);
      INSERT INTO "ReturnCase" VALUES ('r1','i1'), ('r2','i3'), ('r3','i4');
      INSERT INTO "StripeRefundRecord" VALUES ('s1','r1',25.00,'succeeded'), ('s2','r1',99.00,'failed'), ('s3','r2',500.00,'succeeded');`);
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
    const { socialPerformanceReport } = await import("./social-report");
    const { collectPostMetrics } = await import("./social-insights");
    const { acquireLease } = await import("./social-worker");

    const now = new Date();
    const connection = await prisma.socialConnection.create({ data: { metaUserId: "meta", connectedById: "admin", tokenCipher: "c", scopes: ["pages_show_list", "read_insights", "instagram_manage_insights"] } });
    let counter = 0;
    const makeAccount = (platform: "FACEBOOK_PAGE" | "INSTAGRAM") => {
      const externalId = `ext${counter++}`;
      return prisma.socialAccount.create({ data: { connectionId: connection.id, platform, externalId, name: externalId, isEnabled: true, pageTokenCipher: encryptSocialToken("tok", accountContext(platform, externalId)) } });
    };
    const fb = await makeAccount("FACEBOOK_PAGE");
    const ig = await makeAccount("INSTAGRAM");
    const affiliateLink = await prisma.affiliateLink.create({ data: { code: "affiliate1".padEnd(22, "_"), userId: "aff1", productId: "p1" } });
    const campaign = await prisma.socialCampaign.create({ data: { name: "Spring", utmCampaign: "spring", createdById: "admin", spend: 4 } });
    const makePost = async (name: string, accountId: string, options: { affiliate?: boolean; campaignId?: string; externalPostId?: string; publishedAt?: Date } = {}) => {
      const post = await prisma.socialPost.create({ data: {
        accountId, createdById: "admin", caption: name, status: "PUBLISHED", deduplicationKey: name, productId: "p1", campaignId: options.campaignId,
        externalPostId: options.externalPostId, publishedAt: options.publishedAt ?? new Date(now.getTime() - hour), permalink: `https://example.test/${name}`
      } });
      const link = await prisma.socialLink.create({ data: { code: `s_${name}`.padEnd(22, "_"), postId: post.id, productId: "p1", affiliateLinkId: options.affiliate ? affiliateLink.id : null, utmSource: "x", utmMedium: "social", utmCampaign: "spring" } });
      return { post, link };
    };
    const houseFb = await makePost("housefb", fb.id, { campaignId: campaign.id });
    const affiliateIg = await makePost("affig", ig.id, { affiliate: true, campaignId: campaign.id });
    const sale = (item: { post: { id: string }; link: { id: string } }, orderItemId: string, revenue: number) =>
      prisma.socialConversion.create({ data: { postId: item.post.id, linkId: item.link.id, orderItemId, revenue, createdAt: new Date(now.getTime() - hour) } });
    await sale(houseFb, "i1", 100); // 25 refunded; failed refund ignored
    await sale(houseFb, "i2", 50); // affiliate-attributed on a house link
    await sale(affiliateIg, "i3", 20); // refund larger than revenue is capped
    await prisma.affiliateAttribution.create({ data: { orderItemId: "i2", affiliateId: "aff1", clickedAt: new Date(now.getTime() - day), expiresAt: new Date(now.getTime() + day), commissionPercent: 10 } });
    const click = (item: { post: { id: string }; link: { id: string } }, accountPlatform: "FACEBOOK_PAGE" | "INSTAGRAM", isBot: boolean, visitor: string, at = new Date(now.getTime() - hour)) =>
      prisma.socialLinkClick.create({ data: { linkId: item.link.id, postId: item.post.id, platform: accountPlatform, isBot, visitorHash: isBot ? null : visitor, clickedAt: at } });
    await click(houseFb, "FACEBOOK_PAGE", false, "v1");
    await click(houseFb, "FACEBOOK_PAGE", false, "v1");
    await click(houseFb, "FACEBOOK_PAGE", false, "v2");
    await click(houseFb, "FACEBOOK_PAGE", true, "");
    await click(affiliateIg, "INSTAGRAM", false, "v3");
    await prisma.socialPostMetric.create({ data: { postId: houseFb.post.id, impressions: 50, reach: 40, likes: 3, comments: 1, shares: 1, saves: 0, capturedAt: new Date(now.getTime() - 3 * hour) } });
    await prisma.socialPostMetric.create({ data: { postId: houseFb.post.id, impressions: 200, reach: 150, likes: 10, comments: 2, shares: 3, saves: 0, capturedAt: new Date(now.getTime() - hour) } });
    const range = { from: new Date(now.getTime() - 7 * day), to: new Date(now.getTime() + hour) };

    await t.test("net revenue after refunds, capped refunds and proportional commissions", async () => {
      const report = await socialPerformanceReport(prisma, range);
      assert.equal(report.totals.conversions, 3);
      assert.equal(report.totals.grossRevenue, 170);
      assert.equal(report.totals.refunds, 45); // 25 + capped 20, failed refund ignored
      assert.equal(report.totals.netRevenue, 125);
      assert.equal(report.totals.marketplaceCommission, 3.75 + 2.5 + 0); // i1 5*0.75, i2 2.5, i3 fully refunded
      assert.equal(report.totals.affiliateCommission, 3); // 5.00 - 2.00 reversed
    });

    await t.test("separates Facebook, Instagram, house and affiliate-linked", async () => {
      const report = await socialPerformanceReport(prisma, range);
      assert.equal(report.byPlatform.FACEBOOK_PAGE.netRevenue, 125);
      assert.equal(report.byPlatform.INSTAGRAM.netRevenue, 0);
      assert.equal(report.bySegment.HOUSE.grossRevenue, 150);
      assert.equal(report.bySegment.AFFILIATE.grossRevenue, 20);
      const matrix = report.byPlatformSegment.find((row) => row.platform === "INSTAGRAM" && row.segment === "AFFILIATE");
      assert.equal(matrix?.conversions, 1);
      assert.equal(report.byPlatformSegment.length, 4);
      assert.equal(report.bySegment.HOUSE.affiliateAttributedConversions, 1, "attribution on a house link is still reported");
      assert.equal(report.bySegment.HOUSE.affiliateAttributedNetRevenue, 50);
    });

    await t.test("clicks exclude bots, count unique visitors and use the latest insights snapshot", async () => {
      const report = await socialPerformanceReport(prisma, range);
      const post = report.posts.find((row) => row.postId === houseFb.post.id)!;
      assert.equal(post.clicks, 3);
      assert.equal(post.botClicks, 1);
      assert.equal(post.uniqueVisitors, 2);
      assert.equal(post.impressions, 200);
      assert.equal(post.engagements, 15);
      assert.equal(post.hasInsights, true);
      assert.equal(report.posts.find((row) => row.postId === affiliateIg.post.id)!.hasInsights, false, "missing insights are not shown as zero");
      assert.equal(report.totals.conversionRate, Math.round((3 / 4) * 10000) / 10000);
    });

    await t.test("ROI uses recorded spend and null without it", async () => {
      const report = await socialPerformanceReport(prisma, range);
      assert.equal(report.totals.spend, 4);
      assert.equal(report.totals.netContribution, 2.25); // 6.25 - 4
      assert.equal(report.totals.roi, 0.5625);
      assert.equal(report.campaigns[0].affiliateLinked, false);
      await prisma.socialCampaign.update({ where: { id: campaign.id }, data: { spend: 0 } });
      assert.equal((await socialPerformanceReport(prisma, range)).totals.roi, null);
    });

    await t.test("filters and date range apply", async () => {
      const facebookOnly = await socialPerformanceReport(prisma, range, { platform: "FACEBOOK_PAGE" });
      assert.equal(facebookOnly.totals.posts, 1);
      const affiliateOnly = await socialPerformanceReport(prisma, range, { segment: "AFFILIATE" });
      assert.equal(affiliateOnly.totals.conversions, 1);
      const old = await socialPerformanceReport(prisma, { from: new Date(now.getTime() - 60 * day), to: new Date(now.getTime() - 30 * day) });
      assert.equal(old.totals.conversions, 0);
      assert.equal(old.totals.clicks, 0);
    });

    type Calls = string[];
    const insightClient = (calls: Calls, behavior: { facebook?: () => unknown; instagram?: () => unknown } = {}) => ({
      getFacebookPostInsights: async (id: string) => { calls.push(`fb:${id}`); return behavior.facebook ? behavior.facebook() : { likes: 1, comments: 0, shares: 0, impressions: 9, unavailable: ["clicks"] }; },
      getInstagramMediaInsights: async (id: string) => { calls.push(`ig:${id}`); return behavior.instagram ? behavior.instagram() : { likes: 2, comments: 1, reach: 5, unavailable: [] }; }
    }) as unknown as MetaClient;

    const fbPublished = await makePost("fbpub", fb.id, { externalPostId: "ext_fb", publishedAt: new Date(now.getTime() - hour) });
    const igPublished = await makePost("igpub", ig.id, { externalPostId: "ext_ig", publishedAt: new Date(now.getTime() - 20 * day) });

    await t.test("collects snapshots for Facebook and Instagram posts and records unavailable metrics", async () => {
      const calls: Calls = [];
      const result = await collectPostMetrics(prisma, insightClient(calls), { now: () => now });
      assert.equal(result.status, "OK");
      assert.equal(result.collected, 2);
      assert.deepEqual(calls.sort(), ["fb:ext_fb", "ig:ext_ig"]);
      const metric = await prisma.socialPostMetric.findFirstOrThrow({ where: { postId: fbPublished.post.id } });
      assert.equal(metric.impressions, 9);
      assert.deepEqual(metric.unavailable, ["clicks"]);
      const post = await prisma.socialPost.findUniqueOrThrow({ where: { id: fbPublished.post.id } });
      assert.equal(post.status, "PUBLISHED", "collection never changes post state");
    });

    await t.test("respects the refresh cadence unless forced", async () => {
      const calls: Calls = [];
      await collectPostMetrics(prisma, insightClient(calls), { now: () => new Date(now.getTime() + hour) });
      assert.equal(calls.length, 0, "fresh snapshots are not refreshed");
      await collectPostMetrics(prisma, insightClient(calls), { now: () => new Date(now.getTime() + 4 * hour) });
      assert.deepEqual(calls, ["fb:ext_fb"], "only the young post is due after 4 hours");
      await collectPostMetrics(prisma, insightClient(calls), { now: () => new Date(now.getTime() + hour), force: true });
      assert.ok(calls.includes("ig:ext_ig"));
    });

    await t.test("skips accounts without insights permission and handles reconnect errors", async () => {
      await prisma.socialConnection.update({ where: { id: connection.id }, data: { scopes: ["pages_show_list", "instagram_manage_insights"] } });
      const calls: Calls = [];
      const missing = await collectPostMetrics(prisma, insightClient(calls), { now: () => now, force: true });
      assert.equal(missing.skippedMissingPermission >= 1, true);
      assert.ok(!calls.some((call) => call.startsWith("fb:")));
      await prisma.socialConnection.update({ where: { id: connection.id }, data: { scopes: ["read_insights", "instagram_manage_insights"] } });
      const expired = await collectPostMetrics(prisma, insightClient([], { instagram: () => { throw new MetaApiError("expired", 400, 190); } }), { now: () => now, force: true });
      assert.deepEqual(expired.reconnectNeeded, [ig.name]);
      assert.equal(expired.failed, 1);
      const account = await prisma.socialAccount.findUniqueOrThrow({ where: { id: ig.id } });
      assert.equal(account.status, "ACTIVE", "insights failures never change account health");
    });

    await t.test("overlapping runs are locked out", async () => {
      assert.equal(await acquireLease(prisma, "social-insights", "other", 60_000, new Date()), true);
      const locked = await collectPostMetrics(prisma, insightClient([]), { now: () => new Date(), force: true });
      assert.equal(locked.status, "LOCKED");
    });
    void igPublished;
  } finally {
    await disconnect?.();
    await server.stop();
    await db.close();
    if (oldEnv.url === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = oldEnv.url;
    if (oldEnv.key === undefined) delete process.env.SOCIAL_TOKEN_ENCRYPTION_KEY; else process.env.SOCIAL_TOKEN_ENCRYPTION_KEY = oldEnv.key;
  }
});
