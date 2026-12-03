import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { buildSocialContent, checkFreshness, priceFingerprint, templateValues } from "./social-content";
import { defaultMerchantSettings, type MerchantContext, type MerchantProductRow } from "./google-merchant";
import { prepareSocialImage, targetSize } from "./social-image";
import { checkCaption, defaultTemplates, renderTemplate, validateTemplateBody } from "./social-templates";

const content = { productId: "p1", title: "Mug", brand: "Acme", vendor: "Acme Co", category: "Home", currency: "USD", price: 20, salePrice: 15, link: "https://x.test/p/mug", hasStoredImage: true, priceFingerprint: priceFingerprint(20, 15, "USD") };

const context: MerchantContext = { baseUrl: "https://gramerbazaar.com", settings: { ...defaultMerchantSettings, categoryMap: { cat: "Home & Garden" } } };
const row: MerchantProductRow = {
  id: "p1", name: "Ceramic Mug", slug: "ceramic-mug", description: "A handmade ceramic mug for everyday coffee.",
  price: "15.00", compareAt: "20.00", currency: "USD", image: "https://cdn.example.com/a.jpg", images: ["https://cdn.example.com/a.jpg"],
  stock: 5, status: "ACTIVE", isActive: true, isApproved: true, approvalStatus: "APPROVED", rejectionReason: null, adultContentMatches: [],
  brand: "Acme", sku: "MUG-1", barcode: "036000291452", shippingWeight: "350", shippingIncluded: true,
  category: { id: "cat", name: "Home", slug: "home" }, vendor: { name: "Acme Co", slug: "acme", isApproved: true },
  media: [{ id: "m1", type: "IMAGE", position: 0 }], productVariants: []
};

test("default templates are valid for their kind", () => {
  for (const template of defaultTemplates) assert.deepEqual(validateTemplateBody(template.body, template.kind), [], template.name);
});

test("templates reject unknown placeholders and misplaced sale fields", () => {
  assert.match(validateTemplateBody("Hi {{title}} {{secret}}", "PRODUCT")[0], /Unknown/);
  assert.ok(validateTemplateBody("{{title}} {{sale_price}}", "PRODUCT").length);
  assert.ok(validateTemplateBody("{{title}}", "SALE").length);
});

test("sale template renders prices, discount and hashtags", () => {
  const sale = defaultTemplates.find((template) => template.kind === "SALE")!;
  const result = renderTemplate(sale, templateValues(content), "FACEBOOK_PAGE");
  assert.deepEqual(result.errors, []);
  assert.match(result.caption, /\$15\.00 \(was \$20\.00, save 25%\)/);
  assert.match(result.caption, /https:\/\/x\.test\/p\/mug/);
  assert.match(result.caption, /#GramerBazaar #Sale$/);
});

test("instagram captions swap the link for link in bio and respect the length limit", () => {
  const product = defaultTemplates.find((template) => template.name === "Product spotlight")!;
  const ig = renderTemplate(product, templateValues({ ...content, salePrice: null }), "INSTAGRAM");
  assert.match(ig.caption, /Link in bio/);
  assert.doesNotMatch(ig.caption, /x\.test/);
  const long = renderTemplate({ body: "{{title}}", hashtags: ["x"], kind: "PRODUCT" }, templateValues({ ...content, title: "a".repeat(3000) }), "INSTAGRAM");
  assert.ok(long.caption.length <= 2200);
  assert.ok(long.warnings.length);
  assert.ok(checkCaption("x".repeat(2201), "INSTAGRAM").length);
});

test("missing values are errors, not blank text", () => {
  const result = renderTemplate({ body: "{{title}} {{brand}}", hashtags: [], kind: "PRODUCT" }, { title: "Mug" }, "FACEBOOK_PAGE");
  assert.ok(result.errors.length);
  assert.equal(result.caption, "");
});

test("price changes make a snapshot stale; unchanged prices stay fresh", () => {
  const snapshot = { productId: "p1", priceFingerprint: priceFingerprint(20, 15, "USD") };
  const eligible = (salePrice: number | null) => ({ eligible: true as const, warnings: [], content: { ...content, salePrice, priceFingerprint: priceFingerprint(20, salePrice, "USD") } });
  assert.equal(checkFreshness(snapshot, eligible(15)).status, "FRESH");
  assert.equal(checkFreshness(snapshot, eligible(12)).status, "STALE");
  assert.equal(checkFreshness(snapshot, eligible(null)).status, "STALE");
  assert.equal(checkFreshness(snapshot, { eligible: false, reasons: ["gone"] }).status, "UNAVAILABLE");
  assert.equal(checkFreshness(snapshot, null).status, "UNAVAILABLE");
  assert.equal(checkFreshness({ productId: null }, null).status, "FRESH");
});

test("content comes from the Merchant Center evaluation and rejects unapproved products", () => {
  const ok = buildSocialContent(row, context);
  assert.equal(ok.eligible, true);
  if (ok.eligible) {
    assert.equal(ok.content.price, 20);
    assert.equal(ok.content.salePrice, 15);
    assert.equal(ok.content.hasStoredImage, true);
  }
  assert.equal(buildSocialContent({ ...row, isApproved: false, approvalStatus: "PENDING" }, context).eligible, false);
  assert.equal(buildSocialContent({ ...row, stock: 0 }, context).eligible, false);
  assert.equal(buildSocialContent({ ...row, status: "SOLD" }, context).eligible, false);
});

test("image sizing keeps aspect ratios within Instagram limits", () => {
  const tall = targetSize(1000, 3000);
  assert.ok(tall.canvasWidth / tall.canvasHeight >= 0.79);
  const wide = targetSize(4000, 1000);
  assert.ok(wide.canvasWidth / wide.canvasHeight <= 1.92);
  assert.equal(targetSize(1000, 1000).canvasWidth, 1000);
  assert.equal(targetSize(4000, 4000).canvasWidth, 1440);
});

test("prepared images are JPEGs with legal dimensions", async () => {
  const png = await sharp({ create: { width: 600, height: 2400, channels: 4, background: { r: 200, g: 20, b: 20, alpha: 0.5 } } }).png().toBuffer();
  const result = await prepareSocialImage(png);
  const meta = await sharp(result.buffer).metadata();
  assert.equal(meta.format, "jpeg");
  assert.ok((meta.width ?? 0) / (meta.height ?? 1) >= 0.79);
  await assert.rejects(() => prepareSocialImage(new Uint8Array(0)));
});
