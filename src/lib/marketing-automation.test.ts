import { test } from "node:test";
import assert from "node:assert/strict";
import { emailOptOutToken, readEmailOptOutToken } from "@/lib/email-layout";
import { buildReviewRequestEmail, hashReviewToken, newReviewToken, parseReviewRequestSettings, reviewSubject, reviewTokenPattern } from "@/lib/review-requests";
import { buildAutoCaption, defaultHashtags, descriptionHighlights, matchesStrategy, parseAutoPostSettings, type AutoPostSettings } from "@/lib/social-auto-post";
import { classifyPublishError } from "@/lib/social-publish-errors";
import { checkCaption } from "@/lib/social-templates";
import { buildEngagementEmail, engagementSubjects, parseVendorEngagementSettings, recipientsForVendor, subjectForWeek } from "@/lib/vendor-engagement";
import { buildXAuthorizationUrl, createXClient, createXOAuthState, pkceChallenge, readXOAuthState, XApiError, xWeightedLength } from "@/lib/x-client";

const secret = "test-secret-test-secret-test-secret";
process.env.AUTH_SECRET ??= secret;

const description = "<p>Each tote is woven by hand from golden jute.</p><ul><li>Fits a 15&quot; laptop</li><li>Cotton lining with zip pocket</li><li>Leather-trimmed handles</li></ul><p>Spot clean only.</p>";
const link = "https://gramerbazaar.com/m/AbCdEfGhIjKlMnOpQrStUv";

test("auto caption: title, highlights, link and hashtags per platform", () => {
  const facebook = buildAutoCaption({ title: "Handwoven Jute Tote", description, category: "Artisan Finds", link, platform: "FACEBOOK_PAGE" });
  assert.match(facebook, /^🌟 New Product on GramerBazaar\n\nHandwoven Jute Tote\n\n✅ Fits a 15" laptop\n✅ Cotton lining with zip pocket\n✅ Leather-trimmed handles\n\nShop Now:\nhttps:\/\/www\.gramerbazaar\.com\/m\//);
  assert.match(facebook, /#GramerBazaar #ArtisanFinds/);
  assert.deepEqual(checkCaption(facebook, "FACEBOOK_PAGE"), []);

  const instagram = buildAutoCaption({ title: "Handwoven Jute Tote", description, category: "Artisan Finds", link, platform: "INSTAGRAM" });
  assert.ok(instagram.includes("Shop Now:\nLink in bio"), "Instagram captions cannot hold links");
  assert.ok(!instagram.includes("https://"));

  const longTitle = "MUB 60W USB-C Fast Charging Cable with Durable Braided Design for Phones, Tablets and Laptops — 10 ft Extra Long Edition";
  const x = buildAutoCaption({ title: longTitle, description, category: "Electronics", link, platform: "X", highlights: ["Fast charging up to 60 watts for every device", "Durable braided nylon design", "USB-C compatibility"], hashtags: ["FastCharging", "USBC", "Cables", "Tech"] });
  assert.ok(xWeightedLength(x) <= 280, `X caption is ${xWeightedLength(x)} characters`);
  assert.ok(x.includes(link));
  assert.deepEqual(checkCaption(x, "X"), []);
});

test("auto caption: AI highlights are used when given; rule-based highlights skip links and long lines", () => {
  assert.deepEqual(descriptionHighlights("<p>Visit https://evil.example now.</p><p>Soft cotton.</p><p>" + "x".repeat(90) + ".</p>"), ["Soft cotton"]);
  const caption = buildAutoCaption({ title: "Cable", description: "<p>Plain.</p>", category: "Electronics", link, platform: "FACEBOOK_PAGE", highlights: ["Fast Charging", "Durable Braided Design", "USB-C Compatibility"], hashtags: ["FastCharging", "USBC"] });
  assert.ok(caption.includes("✅ Fast Charging\n✅ Durable Braided Design\n✅ USB-C Compatibility"));
  assert.ok(caption.endsWith("#GramerBazaar #FastCharging #USBC"));
  assert.deepEqual(defaultHashtags("Handwoven Jute Tote with Pocket", "Home & Living"), ["GramerBazaar", "HomeLiving", "HandwovenJute", "Tote", "Pocket"]);
  assert.deepEqual(defaultHashtags("MUB 60W USB-C Fast Charging Cable", "Electronics").slice(0, 3), ["GramerBazaar", "Electronics", "FastCharging"]);
});

test("auto post strategies", () => {
  const base: AutoPostSettings = { ...parseAutoPostSettings(null), enabled: true };
  const product = { isFeatured: false, reviewedAt: new Date("2026-11-20T00:00:00Z"), vendor: { createdAt: new Date("2026-11-10T00:00:00Z") } };
  assert.equal(matchesStrategy({ ...base, strategy: "EVERY_APPROVED" }, product), true);
  assert.equal(matchesStrategy({ ...base, strategy: "FEATURED" }, product), false);
  assert.equal(matchesStrategy({ ...base, strategy: "FEATURED" }, { ...product, isFeatured: true }), true);
  assert.equal(matchesStrategy({ ...base, strategy: "NEW_VENDOR" }, product), true);
  assert.equal(matchesStrategy({ ...base, strategy: "NEW_VENDOR" }, { ...product, vendor: { createdAt: new Date("2025-01-01T00:00:00Z") } }), false);
  assert.equal(matchesStrategy({ ...base, strategy: "BEST_SELLING" }, product), false);
  assert.equal(matchesStrategy({ ...base, strategy: "BEST_SELLING" }, product, true), true);
  assert.equal(matchesStrategy({ ...base, strategy: "ADMIN_SELECTED" }, { ...product, isFeatured: true }), false);
  const defaults = parseAutoPostSettings("not json");
  assert.equal(defaults.enabled, false);
  assert.equal(defaults.strategy, "FEATURED");
  assert.equal(defaults.delayMinutes, 60);
  assert.equal(defaults.reviewBeforePosting, false);
  assert.equal(parseAutoPostSettings(JSON.stringify({ enabled: true, strategy: "EVERY_APPROVED" })).delayMinutes, 60, "older settings get new defaults");
});

test("X OAuth state is signed, bound to the admin and expires", () => {
  const now = Date.UTC(2026, 10, 23);
  const { state, verifier } = createXOAuthState("admin-1", secret, now);
  assert.deepEqual(readXOAuthState(state, secret, now + 1000), { adminId: "admin-1", verifier });
  assert.equal(readXOAuthState(state, "other-secret", now), null);
  assert.equal(readXOAuthState(`${state}x`, secret, now), null);
  assert.equal(readXOAuthState(state, secret, now + 11 * 60 * 1000), null);
  const url = new URL(buildXAuthorizationUrl({ clientId: "client", clientSecret: "s", redirectUri: "https://gramerbazaar.com/api/admin/social/x/callback" }, state, verifier));
  assert.equal(url.origin + url.pathname, "https://x.com/i/oauth2/authorize");
  assert.equal(url.searchParams.get("code_challenge"), pkceChallenge(verifier));
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("scope"), "tweet.read tweet.write users.read media.write offline.access");
});

test("X client: upload image, create post, refresh token, classify errors", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const responses: Response[] = [
    new Response(JSON.stringify({ data: { id: "media-1", media_key: "3_1" } }), { status: 200 }),
    new Response(JSON.stringify({ data: { id: "post-9", text: "hi" } }), { status: 201 }),
    new Response(JSON.stringify({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 7200, scope: "tweet.write offline.access" }), { status: 200 }),
    new Response(JSON.stringify({ title: "Unauthorized", detail: "Unauthorized" }), { status: 401 }),
    new Response("", { status: 503 }),
    new Response(JSON.stringify({ title: "Too Many Requests" }), { status: 429 })
  ];
  const fake: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    const next = responses.shift();
    if (!next) throw new Error("no response");
    return next;
  };
  const client = createXClient({ clientId: "client", clientSecret: "secret", redirectUri: "https://example.test/cb" }, fake);
  assert.equal(await client.uploadImage("token", Buffer.from("img")), "media-1");
  assert.equal(JSON.parse(String(calls[0].init?.body)).media_category, "tweet_image");
  assert.deepEqual(await client.createPost("token", "Hello", ["media-1"]), { id: "post-9" });
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)), { text: "Hello", media: { media_ids: ["media-1"] } });
  const tokens = await client.refresh("old-refresh");
  assert.equal(tokens.refreshToken, "new-refresh");
  assert.match(String((calls[2].init?.headers as Record<string, string>).Authorization), /^Basic /);

  const unauthorized = await client.createPost("token", "x", []).catch((error: unknown) => error);
  assert.ok(unauthorized instanceof XApiError);
  assert.equal(classifyPublishError(unauthorized).kind, "RECONNECT");
  const serverError = await client.createPost("token", "x", []).catch((error: unknown) => error);
  assert.equal(classifyPublishError(serverError).kind, "AMBIGUOUS", "a 5xx on create may have posted, never retry blindly");
  const limited = await client.createPost("token", "x", []).catch((error: unknown) => error);
  assert.equal(classifyPublishError(limited).kind, "RATE_LIMIT");
  assert.equal(xWeightedLength(`abc ${link}`), 4 + 23);
});

test("vendor engagement email: store, product count, dashboard button, opt-out", async () => {
  const email = buildEngagementEmail({ vendorName: "Rahim", storeName: "Dhaka Crafts", productCount: 12, activeCount: 10, pendingCount: 2, subject: subjectForWeek(), trackingId: "ve_abcdefghijklmnopqrstuv", vendorId: "vendor-1" }, "https://gramerbazaar.com");
  assert.match(email.html, /Hi Rahim/);
  assert.match(email.html, /Dhaka Crafts/);
  assert.match(email.html, /<strong>Products:<\/strong> 12 \(10 live\)/);
  assert.match(email.html, /href="https:\/\/www\.gramerbazaar\.com\/api\/email\/click\/ve_abcdefghijklmnopqrstuv"[^>]*>Open Vendor Dashboard/);
  assert.match(email.html, /\/api\/email\/open\/ve_abcdefghijklmnopqrstuv/);
  assert.match(email.text, /Open Vendor Dashboard: https:\/\/www\.gramerbazaar\.com\/api\/email\/click\//);
  const token = decodeURIComponent(/email-preferences\?token=([^"&]+)/.exec(email.html)?.[1] ?? "");
  assert.equal(readEmailOptOutToken("vendor-engagement", token), "vendor-1");
  assert.equal(readEmailOptOutToken("review-requests", token), null, "tokens are scoped to their email type");
  assert.ok(engagementSubjects.includes(subjectForWeek(new Date("2026-11-23T00:00:00Z"))));
  assert.notEqual(subjectForWeek(new Date("2026-11-23T00:00:00Z")), subjectForWeek(new Date("2026-11-30T00:00:00Z")), "subjects rotate weekly");
  assert.deepEqual(await recipientsForVendor({ secondaryNotificationEmail: "Ops@Shop.com", secondaryNotificationEmailVerifiedAt: new Date(), user: { email: "owner@shop.com" } }), ["owner@shop.com", "ops@shop.com"]);
  assert.deepEqual(await recipientsForVendor({ secondaryNotificationEmail: "ops@shop.com", secondaryNotificationEmailVerifiedAt: null, user: { email: "owner@shop.com" } }), ["owner@shop.com"], "unverified secondary email is not used");
  assert.deepEqual(parseVendorEngagementSettings(null), { enabled: false, intervalDays: 7 });
});

test("review request email and token", () => {
  const token = newReviewToken();
  assert.match(token, reviewTokenPattern);
  assert.notEqual(hashReviewToken(token), token);
  assert.equal(hashReviewToken(token), hashReviewToken(token));
  const email = buildReviewRequestEmail({ customerName: "Sarah", orderNumber: "MUB-1048", items: [{ name: "Jute Tote", image: "/api/products/p1/media/m1" }, { name: "Clay Mug", image: null }], token, trackingId: "rr_abcdefghijklmnopqrstuv", userId: "user-1" }, "https://gramerbazaar.com");
  assert.equal(reviewSubject, "How was your purchase from GramerBazaar?");
  assert.match(email.html, /Thank you for shopping with GramerBazaar/);
  assert.match(email.html, /MUB-1048/);
  assert.match(email.html, /Jute Tote/);
  assert.match(email.html, /Clay Mug/);
  assert.match(email.html, /src="https:\/\/www\.gramerbazaar\.com\/api\/products\/p1\/media\/m1"/);
  assert.match(email.html, new RegExp(`href="https://www\\.gramerbazaar\\.com/review/${token}"[^>]*>Write Reviews`));
  assert.equal(email.reviewUrl, `https://gramerbazaar.com/review/${token}`);
  assert.deepEqual(parseReviewRequestSettings(JSON.stringify({ enabled: true, delayDays: 3 })), { enabled: true, delayDays: 3 });
  assert.deepEqual(parseReviewRequestSettings(JSON.stringify({ enabled: true, delayDays: 5 })), { enabled: false, delayDays: 1 }, "only 1, 3 or 7 days");
  const optOut = emailOptOutToken("review-requests", "user-1");
  assert.equal(readEmailOptOutToken("review-requests", optOut), "user-1");
  assert.equal(readEmailOptOutToken("review-requests", optOut.replace(/.$/, (character) => character === "a" ? "b" : "a")), null);
});
