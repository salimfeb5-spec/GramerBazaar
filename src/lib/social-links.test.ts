import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const human = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 300.0";
const crawler = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
const secret = "test-social-secret";
const affiliateCookie = "gramerbazaar-affiliate-click";
const socialCookie = "gramerbazaar-social-click";
const code = (name: string) => `s_${name}`.padEnd(22, "_");

test("social links: house and affiliate attribution, click tracking, conversions and cookies", async (t) => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  const oldUrl = process.env.DATABASE_URL;
  const oldSecret = process.env.AUTH_SECRET;
  let disconnect: (() => Promise<void>) | undefined;
  try {
    await db.exec(`
      CREATE TYPE "Role" AS ENUM ('CUSTOMER', 'VENDOR', 'ADMIN', 'AFFILIATE');
      CREATE TABLE "User" ("id" text PRIMARY KEY, "role" "Role" NOT NULL, "isActive" boolean NOT NULL);
      CREATE TABLE "Vendor" ("id" text PRIMARY KEY, "userId" text NOT NULL, "slug" text NOT NULL, "isApproved" boolean NOT NULL, "affiliateProgramEnabled" boolean NOT NULL, "affiliateCommissionPercent" numeric NOT NULL);
      CREATE TABLE "Product" ("id" text PRIMARY KEY, "name" text NOT NULL DEFAULT 'Product', "slug" text NOT NULL, "isActive" boolean NOT NULL, "isApproved" boolean NOT NULL, "status" text NOT NULL, "vendorId" text);
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "userId" text NOT NULL);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "productId" text NOT NULL, "vendorId" text, "unitPrice" numeric(12,2) NOT NULL, "quantity" integer NOT NULL);
      CREATE TABLE "SiteSetting" ("key" text PRIMARY KEY, "value" text NOT NULL);
      CREATE TABLE "RateLimitBucket" ("key" text PRIMARY KEY, "hits" integer NOT NULL, "resetAt" timestamp NOT NULL);
      INSERT INTO "User" VALUES ('admin','ADMIN',true), ('aff1','AFFILIATE',true), ('aff2','AFFILIATE',true), ('off','AFFILIATE',false), ('cust','CUSTOMER',true), ('vu','VENDOR',true);
      INSERT INTO "Vendor" VALUES ('v1','vu','shop',true,true,5);
      INSERT INTO "Product" ("id","slug","isActive","isApproved","status","vendorId") VALUES ('p1','widget',true,true,'ACTIVE','v1'), ('p2','gadget',true,true,'ACTIVE','v1');
      INSERT INTO "Order" VALUES ('o1','cust'), ('o2','cust');
      INSERT INTO "OrderItem" VALUES ('i1','o1','p1','v1',10.00,2), ('i2','o1','p2','v1',5.00,1), ('i3','o2','p1','v1',4.00,3);`);
    for (const migration of ["20261110220000_affiliate_links", "20261110230000_affiliate_attribution", "20261111000000_affiliate_click_events", "20261111070000_social_meta_foundation", "20261111160000_social_publishing", "20261111190000_social_scheduling", "20261111210000_social_analytics"]) {
      await db.exec(await readFile(`prisma/migrations/${migration}/migration.sql`, "utf8"));
    }
    await server.start();
    process.env.DATABASE_URL = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1`;
    process.env.AUTH_SECRET = secret;
    const { prisma } = await import("./prisma");
    disconnect = () => prisma.$disconnect();
    const { GET: visitSocial } = await import("../app/m/[code]/route");
    const { GET: visitAffiliate } = await import("../app/r/[code]/route");
    const { readAffiliateClick } = await import("./affiliate-click");
    const { readSocialClick } = await import("./social-click");
    const { attributeAffiliateOrder } = await import("./affiliate-attribution");
    const { recordSocialConversions } = await import("./social-attribution");
    const { socialClickAnalytics } = await import("./social-analytics");

    const a1 = await prisma.affiliateLink.create({ data: { code: "affiliate1".padEnd(22, "_"), userId: "aff1", productId: "p1" } });
    const a2 = await prisma.affiliateLink.create({ data: { code: "affiliate2".padEnd(22, "_"), userId: "aff2", productId: "p1" } });
    const aOff = await prisma.affiliateLink.create({ data: { code: "affiliateoff".padEnd(22, "_"), userId: "off", productId: "p1" } });
    const connection = await prisma.socialConnection.create({ data: { metaUserId: "meta", connectedById: "admin", tokenCipher: "cipher" } });
    const fb = await prisma.socialAccount.create({ data: { connectionId: connection.id, platform: "FACEBOOK_PAGE", externalId: "page", name: "Page" } });
    const ig = await prisma.socialAccount.create({ data: { connectionId: connection.id, platform: "INSTAGRAM", externalId: "ig", name: "IG" } });
    let postNumber = 0;
    const makeLink = async (name: string, accountId: string, options: { productId?: string; affiliateLinkId?: string; status?: "PUBLISHED" | "CANCELLED" } = {}) => {
      const post = await prisma.socialPost.create({ data: { accountId, createdById: "admin", caption: name, status: options.status ?? "PUBLISHED", deduplicationKey: `k${postNumber++}`, productId: options.productId ?? null } });
      return prisma.socialLink.create({ data: {
        code: code(name), postId: post.id, productId: options.productId ?? null, affiliateLinkId: options.affiliateLinkId ?? null,
        utmSource: accountId === fb.id ? "facebook" : "instagram", utmMedium: "social", utmCampaign: "spring-sale"
      } });
    };
    const house = await makeLink("house", fb.id, { productId: "p1" });
    const affiliatePost = await makeLink("affiliate", ig.id, { productId: "p1", affiliateLinkId: a1.id });
    const affiliate2Post = await makeLink("affiliate2", ig.id, { productId: "p1", affiliateLinkId: a2.id });
    const inactivePost = await makeLink("inactive", ig.id, { productId: "p1", affiliateLinkId: aOff.id });
    const general = await makeLink("general", fb.id);
    const cancelled = await makeLink("cancelled", fb.id, { productId: "p1", status: "CANCELLED" });

    const social = (link: { code: string }, userAgent = human) => visitSocial(
      new Request(`https://shop.example.test/m/${link.code}`, { headers: { "user-agent": userAgent, "x-real-ip": "203.0.113.7" } }), { params: Promise.resolve({ code: link.code }) });
    const direct = (link: { code: string }) => visitAffiliate(new Request(`https://shop.example.test/r/${link.code}`), { params: Promise.resolve({ code: link.code }) });
    const linkClicks = async (id: string) => (await prisma.affiliateLink.findUniqueOrThrow({ where: { id } })).clicks;

    await t.test("house link: tracks click, sets only the social cookie, never touches affiliate attribution", async () => {
      const response = await social(house);
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("location"), "https://shop.example.test/products/widget?utm_source=facebook&utm_medium=social&utm_campaign=spring-sale");
      assert.ok(response.cookies.get(socialCookie)?.value);
      assert.equal(response.cookies.get(affiliateCookie), undefined);
      assert.ok(!(response.headers.get("set-cookie") ?? "").includes(affiliateCookie));
      const click = await prisma.socialLinkClick.findFirstOrThrow({ where: { linkId: house.id } });
      assert.equal(click.isBot, false);
      assert.equal(click.platform, "FACEBOOK_PAGE");
      assert.ok(click.visitorHash);
      assert.equal(click.id, readSocialClick(response.cookies.get(socialCookie)!.value, secret)?.clickId);
      assert.equal((await prisma.socialLink.findUniqueOrThrow({ where: { id: house.id } })).clicks, 1);
      assert.equal(await prisma.affiliateClickEvent.count(), 0);
      assert.equal(await linkClicks(a1.id), 0);
    });

    await t.test("affiliate social link: same affiliate cookie and click event as /r/[code]", async () => {
      const viaSocial = await social(affiliatePost);
      assert.equal(viaSocial.status, 302);
      const affiliate = viaSocial.cookies.get(affiliateCookie);
      assert.ok(affiliate?.value && viaSocial.cookies.get(socialCookie)?.value);
      const social1 = readAffiliateClick(affiliate.value, secret)!;
      assert.equal(social1.affiliateId, "aff1");
      assert.equal(social1.linkId, a1.id);
      const event = await prisma.affiliateClickEvent.findUniqueOrThrow({ where: { id: social1.clickId! } });
      assert.equal(event.expiresAt.getTime(), social1.expiresAt);
      assert.equal(await linkClicks(a1.id), 1);

      const viaDirect = await direct(a1);
      const direct1 = viaDirect.cookies.get(affiliateCookie)!;
      const directClick = readAffiliateClick(direct1.value, secret)!;
      assert.equal(directClick.affiliateId, social1.affiliateId);
      assert.equal(directClick.linkId, social1.linkId);
      assert.equal(directClick.expiresAt - directClick.clickedAt, social1.expiresAt - social1.clickedAt);
      for (const key of ["httpOnly", "sameSite", "path", "maxAge"] as const) assert.equal(direct1[key], affiliate[key], key);
      assert.equal(await linkClicks(a1.id), 2);
    });

    await t.test("affiliate social link degrades safely when the affiliate cannot earn", async () => {
      const before = await prisma.affiliateClickEvent.count();
      const inactive = await social(inactivePost);
      assert.equal(inactive.status, 302);
      assert.equal(inactive.cookies.get(affiliateCookie), undefined);
      assert.ok(inactive.cookies.get(socialCookie)?.value);
      await db.exec(`UPDATE "Vendor" SET "affiliateProgramEnabled" = false`);
      const closed = await social(affiliatePost);
      await db.exec(`UPDATE "Vendor" SET "affiliateProgramEnabled" = true`);
      assert.equal(closed.cookies.get(affiliateCookie), undefined);
      assert.ok(closed.cookies.get(socialCookie)?.value);
      assert.equal(await prisma.affiliateClickEvent.count(), before);
    });

    await t.test("bots and previews are recorded but never counted or given cookies", async () => {
      const clicks = await prisma.socialLink.findUniqueOrThrow({ where: { id: affiliatePost.id } });
      const affiliateClicks = await linkClicks(a1.id);
      const events = await prisma.affiliateClickEvent.count();
      const response = await social(affiliatePost, crawler);
      assert.equal(response.status, 302);
      assert.equal(response.cookies.getAll().length, 0);
      assert.equal((await prisma.socialLink.findUniqueOrThrow({ where: { id: affiliatePost.id } })).clicks, clicks.clicks);
      assert.equal(await linkClicks(a1.id), affiliateClicks);
      assert.equal(await prisma.affiliateClickEvent.count(), events);
      const bot = await prisma.socialLinkClick.findFirstOrThrow({ where: { linkId: affiliatePost.id, isBot: true } });
      assert.equal(bot.visitorHash, null);
    });

    await t.test("invalid, cancelled and unavailable links", async () => {
      assert.equal((await social({ code: "bad" })).status, 404);
      assert.equal((await social(cancelled)).status, 404);
      await db.exec(`UPDATE "Product" SET "isActive" = false WHERE "id" = 'p1'`);
      const gone = await social(affiliatePost);
      await db.exec(`UPDATE "Product" SET "isActive" = true WHERE "id" = 'p1'`);
      assert.equal(gone.headers.get("location"), "https://shop.example.test/");
      assert.equal(gone.cookies.getAll().length, 0);
    });

    const jar = new Map<string, string>();
    const remember = (response: Response & { cookies: { getAll(): { name: string; value: string }[] } }) => { for (const cookie of response.cookies.getAll()) jar.set(cookie.name, cookie.value); };
    const customerOrder = async (order: string, customer = "cust", now = new Date()) => {
      const affiliate = readAffiliateClick(jar.get(affiliateCookie), secret);
      const click = readSocialClick(jar.get(socialCookie), secret);
      return prisma.$transaction(async (transaction) => ({
        affiliate: affiliate ? await attributeAffiliateOrder(transaction, order, customer, affiliate, now) : 0,
        social: click ? await recordSocialConversions(transaction, order, customer, click, now) : 0
      }));
    };

    await t.test("last valid affiliate click wins; a later house click does not overwrite it", async () => {
      remember(await social(affiliatePost));
      const first = jar.get(affiliateCookie)!;
      const houseResponse = await social(house);
      remember(houseResponse);
      assert.equal(houseResponse.cookies.get(affiliateCookie), undefined);
      assert.equal(jar.get(affiliateCookie), first);
      assert.equal(readAffiliateClick(jar.get(affiliateCookie), secret)?.affiliateId, "aff1");

      remember(await direct(a2));
      assert.notEqual(jar.get(affiliateCookie), first);
      assert.equal(readAffiliateClick(jar.get(affiliateCookie), secret)?.affiliateId, "aff2");
      remember(await social(affiliate2Post));
      assert.equal(readAffiliateClick(jar.get(affiliateCookie), secret)?.linkId, a2.id);
      remember(await social(house));
      assert.equal(readAffiliateClick(jar.get(affiliateCookie), secret)?.affiliateId, "aff2");
    });

    await t.test("checkout records the affiliate attribution and the social conversion independently", async () => {
      const result = await customerOrder("o1");
      assert.deepEqual(result, { affiliate: 1, social: 1 });
      const attribution = await prisma.affiliateAttribution.findUniqueOrThrow({ where: { orderItemId: "i1" } });
      assert.equal(attribution.affiliateId, "aff2");
      assert.equal(Number(attribution.commissionPercent), 5);
      const conversion = await prisma.socialConversion.findUniqueOrThrow({ where: { orderItemId: "i1" } });
      assert.equal(conversion.linkId, house.id);
      assert.equal(Number(conversion.revenue), 20);
      assert.equal(await prisma.socialConversion.count({ where: { orderItemId: "i2" } }), 0);
      assert.deepEqual(await customerOrder("o1"), { affiliate: 0, social: 0 });
    });

    await t.test("conversion guards", async () => {
      const click = readSocialClick(jar.get(socialCookie), secret)!;
      const run = (value: typeof click, customer = "cust", now = new Date()) => prisma.$transaction((transaction) => recordSocialConversions(transaction, "o2", customer, value, now));
      assert.equal(await run(click, "aff1"), 0);
      assert.equal(await run({ ...click, clickId: "2b18c5a6-7690-4bdb-9065-68c5528dc234" }), 0);
      assert.equal(await run({ ...click, postId: affiliatePost.postId }), 0);
      assert.equal(await run(click, "cust", new Date(click.expiresAt + 1)), 0);
      const bot = await prisma.socialLinkClick.findFirstOrThrow({ where: { isBot: true } });
      assert.equal(await run({ ...click, linkId: bot.linkId, postId: bot.postId, clickId: bot.id }), 0);
      remember(await social(general));
      assert.equal(await run(readSocialClick(jar.get(socialCookie), secret)!), 0);
      remember(await social(house));
      assert.equal(await run(readSocialClick(jar.get(socialCookie), secret)!), 1);
      assert.equal(Number((await prisma.socialConversion.findUniqueOrThrow({ where: { orderItemId: "i3" } })).revenue), 12);
    });

    await t.test("cookies are signed, scoped and not interchangeable", () => {
      const affiliateValue = jar.get(affiliateCookie)!;
      const socialValue = jar.get(socialCookie)!;
      assert.equal(readSocialClick(affiliateValue, secret), null);
      assert.equal(readAffiliateClick(socialValue, secret), null);
      assert.equal(readSocialClick(socialValue, "another-secret"), null);
      assert.equal(readSocialClick(`${socialValue.slice(0, -2)}xx`, secret), null);
      assert.equal(readSocialClick(undefined, secret), null);
      const click = readSocialClick(socialValue, secret)!;
      assert.equal(readSocialClick(socialValue, secret, click.expiresAt + 1), null);
    });

    await t.test("click analytics exclude bots and report conversions", async () => {
      const report = await socialClickAnalytics(prisma, { from: new Date(Date.now() - 86400000), to: new Date(Date.now() + 60000) });
      const humanClicks = await prisma.socialLinkClick.count({ where: { isBot: false } });
      assert.equal(report.totals.clicks, humanClicks);
      assert.ok(report.totals.botClicks >= 1);
      assert.equal(report.totals.conversions, 2);
      assert.equal(report.totals.revenue, 32);
      const row = report.posts.find((post) => post.postId === house.postId)!;
      assert.equal(row.platform, "FACEBOOK_PAGE");
      assert.equal(row.conversions, 2);
      assert.equal(row.uniqueVisitors, 1);
      assert.ok(row.conversionRate > 0);
      assert.equal(report.byPlatform.FACEBOOK_PAGE.clicks + report.byPlatform.INSTAGRAM.clicks, humanClicks);
    });
  } finally {
    await disconnect?.();
    await server.stop();
    await db.close();
    if (oldUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldUrl;
    if (oldSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = oldSecret;
  }
});
