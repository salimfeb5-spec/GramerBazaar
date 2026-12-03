import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { hashMetaUserId, parseSignedRequest, verifyWebhookSignature, webhookChallenge } from "./meta-compliance";

const secret = "app-secret";
const signedRequest = (payload: object, key = secret) => {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${createHmac("sha256", key).update(body).digest("base64url")}.${body}`;
};

test("webhook signature is verified over the raw body", () => {
  const body = '{"object":"page","entry":[]}';
  const header = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  assert.equal(verifyWebhookSignature(body, header, secret), true);
  assert.equal(verifyWebhookSignature(`${body} `, header, secret), false);
  assert.equal(verifyWebhookSignature(body, header, "other"), false);
  assert.equal(verifyWebhookSignature(body, null, secret), false);
  assert.equal(verifyWebhookSignature(body, "sha256=abc", secret), false);
  assert.equal(verifyWebhookSignature(body, header.replace("sha256=", ""), secret), false);
});

test("webhook challenge needs subscribe mode and the exact verify token", () => {
  const params = (query: string) => new URLSearchParams(query);
  assert.equal(webhookChallenge(params("hub.mode=subscribe&hub.verify_token=tok&hub.challenge=123"), "tok"), "123");
  assert.equal(webhookChallenge(params("hub.mode=subscribe&hub.verify_token=bad&hub.challenge=123"), "tok"), null);
  assert.equal(webhookChallenge(params("hub.mode=unsubscribe&hub.verify_token=tok&hub.challenge=123"), "tok"), null);
  assert.equal(webhookChallenge(params("hub.mode=subscribe&hub.verify_token=tok"), "tok"), null);
  assert.equal(webhookChallenge(params("hub.mode=subscribe&hub.verify_token=&hub.challenge=1"), ""), null, "unset token never verifies");
  assert.equal(webhookChallenge(params("hub.mode=subscribe&hub.challenge=1"), undefined), null);
});

test("signed_request parsing rejects tampering, wrong secret and wrong algorithm", () => {
  const good = signedRequest({ algorithm: "HMAC-SHA256", user_id: "u1" });
  assert.deepEqual(parseSignedRequest(good, secret), { userId: "u1" });
  assert.equal(parseSignedRequest(good, "other"), null);
  assert.equal(parseSignedRequest(signedRequest({ algorithm: "HMAC-SHA1", user_id: "u1" }), secret), null);
  assert.equal(parseSignedRequest(signedRequest({ algorithm: "HMAC-SHA256" }), secret), null);
  const [signature, payload] = good.split(".");
  const forged = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "victim" })).toString("base64url");
  assert.equal(parseSignedRequest(`${signature}.${forged}`, secret), null);
  assert.equal(parseSignedRequest(`${signature}.${payload}.x`, secret), null);
  assert.equal(parseSignedRequest("garbage", secret), null);
});

test("Meta webhook, deauthorize and data-deletion routes", async (t) => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  const saved = { url: process.env.DATABASE_URL, secret: process.env.META_APP_SECRET, verify: process.env.META_WEBHOOK_VERIFY_TOKEN, site: process.env.NEXT_PUBLIC_SITE_URL };
  let disconnect: (() => Promise<void>) | undefined;
  try {
    await db.exec(`
      CREATE TYPE "Role" AS ENUM ('CUSTOMER', 'VENDOR', 'ADMIN', 'AFFILIATE');
      CREATE TABLE "User" ("id" text PRIMARY KEY, "role" "Role" NOT NULL, "isActive" boolean NOT NULL);
      CREATE TABLE "Vendor" ("id" text PRIMARY KEY, "userId" text NOT NULL, "slug" text NOT NULL, "isApproved" boolean NOT NULL, "affiliateProgramEnabled" boolean NOT NULL, "affiliateCommissionPercent" numeric NOT NULL);
      CREATE TABLE "Product" ("id" text PRIMARY KEY, "name" text NOT NULL DEFAULT 'Product', "slug" text NOT NULL, "isActive" boolean NOT NULL, "isApproved" boolean NOT NULL, "status" text NOT NULL, "vendorId" text);
      CREATE TABLE "Order" ("id" text PRIMARY KEY, "userId" text NOT NULL);
      CREATE TABLE "OrderItem" ("id" text PRIMARY KEY, "orderId" text NOT NULL, "productId" text NOT NULL, "vendorId" text, "unitPrice" numeric(12,2) NOT NULL, "quantity" integer NOT NULL);
      CREATE TABLE "RateLimitBucket" ("key" text PRIMARY KEY, "hits" integer NOT NULL, "resetAt" timestamp NOT NULL);
      INSERT INTO "User" VALUES ('admin','ADMIN',true);`);
    for (const migration of ["20261110220000_affiliate_links", "20261110230000_affiliate_attribution", "20261111000000_affiliate_click_events", "20261111070000_social_meta_foundation", "20261111160000_social_publishing", "20261111190000_social_scheduling", "20261111210000_social_analytics", "20261111230000_meta_compliance"]) {
      await db.exec(await readFile(`prisma/migrations/${migration}/migration.sql`, "utf8"));
    }
    await server.start();
    process.env.DATABASE_URL = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1`;
    process.env.META_APP_SECRET = secret;
    process.env.META_WEBHOOK_VERIFY_TOKEN = "verify-me";
    process.env.NEXT_PUBLIC_SITE_URL = "https://shop.example.test";
    const { prisma } = await import("@/lib/prisma");
    disconnect = () => prisma.$disconnect();
    const webhook = await import("../app/api/meta/webhook/route");
    const deletion = await import("../app/api/meta/data-deletion/route");
    const deauthorize = await import("../app/api/meta/deauthorize/route");
    const { deletionStatus } = await import("./meta-compliance");

    await t.test("webhook GET handshake", async () => {
      const ok = await webhook.GET(new Request("https://shop.example.test/api/meta/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=abc"));
      assert.equal(ok.status, 200);
      assert.equal(await ok.text(), "abc");
      const bad = await webhook.GET(new Request("https://shop.example.test/api/meta/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=abc"));
      assert.equal(bad.status, 403);
    });

    await t.test("webhook POST requires a valid signature", async () => {
      const body = JSON.stringify({ object: "page", entry: [{ id: "1" }, { id: "2" }] });
      const post = (headers: Record<string, string>, payload = body) => webhook.POST(new Request("https://shop.example.test/api/meta/webhook", { method: "POST", body: payload, headers }));
      const good = await post({ "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` });
      assert.equal(good.status, 200);
      assert.deepEqual(await good.json(), { received: true, entries: 2 });
      assert.equal((await post({})).status, 403);
      assert.equal((await post({ "x-hub-signature-256": "sha256=00" })).status, 403);
      const notJson = "not json";
      assert.equal((await post({ "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(notJson).digest("hex")}` }, notJson)).status, 400);
    });

    const connection = await prisma.socialConnection.create({ data: { metaUserId: "meta-user-1", connectedById: "admin", tokenCipher: "cipher", scopes: ["pages_show_list"] } });
    const other = await prisma.socialConnection.create({ data: { metaUserId: "meta-user-2", connectedById: "admin", tokenCipher: "cipher2" } });
    const account = await prisma.socialAccount.create({ data: { connectionId: connection.id, platform: "FACEBOOK_PAGE", externalId: "page1", name: "Page", isEnabled: true, pageTokenCipher: "page-cipher" } });
    const otherAccount = await prisma.socialAccount.create({ data: { connectionId: other.id, platform: "FACEBOOK_PAGE", externalId: "page2", name: "Other", isEnabled: true, pageTokenCipher: "page-cipher2" } });
    const form = (value: string) => new Request("https://shop.example.test/api/meta/data-deletion", { method: "POST", body: new URLSearchParams({ signed_request: value }) });

    await t.test("rejects bad signed requests without touching data", async () => {
      assert.equal((await deletion.POST(form(signedRequest({ algorithm: "HMAC-SHA256", user_id: "meta-user-1" }, "wrong")))).status, 400);
      assert.equal((await deletion.POST(new Request("https://shop.example.test/x", { method: "POST", body: "{}" }))).status, 400);
      assert.equal((await prisma.socialConnection.findUniqueOrThrow({ where: { id: connection.id } })).status, "ACTIVE");
      assert.equal(await prisma.metaDeletionRequest.count(), 0);
    });

    await t.test("data deletion removes tokens, Meta user id and accounts, and returns a confirmation URL", async () => {
      const response = await deletion.POST(form(signedRequest({ algorithm: "HMAC-SHA256", user_id: "meta-user-1" })));
      assert.equal(response.status, 200);
      const body = await response.json() as { url: string; confirmation_code: string };
      assert.equal(body.url, `https://shop.example.test/data-deletion?code=${body.confirmation_code}`);
      const gone = await prisma.socialConnection.findUniqueOrThrow({ where: { id: connection.id } });
      assert.equal(gone.status, "REVOKED");
      assert.equal(gone.tokenCipher, "");
      assert.notEqual(gone.metaUserId, "meta-user-1");
      assert.deepEqual(gone.scopes, []);
      const removed = await prisma.socialAccount.findUniqueOrThrow({ where: { id: account.id } });
      assert.equal(removed.status, "REMOVED");
      assert.equal(removed.isEnabled, false);
      assert.equal(removed.pageTokenCipher, null);
      const untouched = await prisma.socialAccount.findUniqueOrThrow({ where: { id: otherAccount.id } });
      assert.equal(untouched.status, "ACTIVE");
      assert.equal(untouched.pageTokenCipher, "page-cipher2");
      const record = await prisma.metaDeletionRequest.findUniqueOrThrow({ where: { confirmationCode: body.confirmation_code } });
      assert.equal(record.status, "COMPLETED");
      assert.equal(record.metaUserHash, hashMetaUserId("meta-user-1"));
      assert.ok(!JSON.stringify(record).includes("meta-user-1"));
      assert.equal((await deletionStatus(prisma, body.confirmation_code))?.status, "COMPLETED");
      assert.equal(await deletionStatus(prisma, "zz"), null);
    });

    await t.test("deletion for an unknown user reports NO_DATA and is repeatable", async () => {
      const response = await deletion.POST(form(signedRequest({ algorithm: "HMAC-SHA256", user_id: "stranger" })));
      const body = await response.json() as { confirmation_code: string };
      assert.equal((await deletionStatus(prisma, body.confirmation_code))?.status, "NO_DATA");
      const again = await deletion.POST(form(signedRequest({ algorithm: "HMAC-SHA256", user_id: "meta-user-1" })));
      assert.equal(again.status, 200);
    });

    await t.test("deauthorize disconnects that user immediately", async () => {
      const response = await deauthorize.POST(new Request("https://shop.example.test/api/meta/deauthorize", { method: "POST", body: new URLSearchParams({ signed_request: signedRequest({ algorithm: "HMAC-SHA256", user_id: "meta-user-2" }) }) }));
      assert.equal(response.status, 200);
      assert.equal((await prisma.socialConnection.findUniqueOrThrow({ where: { id: other.id } })).status, "REVOKED");
      assert.equal((await prisma.socialAccount.findUniqueOrThrow({ where: { id: otherAccount.id } })).pageTokenCipher, null);
      assert.equal((await prisma.metaDeletionRequest.findFirstOrThrow({ where: { metaUserHash: hashMetaUserId("meta-user-2") } })).source, "DEAUTHORIZE");
      const bad = await deauthorize.POST(new Request("https://shop.example.test/api/meta/deauthorize", { method: "POST", body: new URLSearchParams({ signed_request: "bad" }) }));
      assert.equal(bad.status, 400);
    });

    await t.test("routes refuse to run without an app secret", async () => {
      delete process.env.META_APP_SECRET;
      assert.equal((await deletion.POST(form("x"))).status, 503);
      assert.equal((await webhook.POST(new Request("https://shop.example.test/w", { method: "POST", body: "{}" }))).status, 503);
      process.env.META_APP_SECRET = secret;
    });
  } finally {
    await disconnect?.();
    await server.stop();
    await db.close();
    for (const [key, value] of [["DATABASE_URL", saved.url], ["META_APP_SECRET", saved.secret], ["META_WEBHOOK_VERIFY_TOKEN", saved.verify], ["NEXT_PUBLIC_SITE_URL", saved.site]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
