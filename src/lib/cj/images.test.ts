import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { downloadCjImage, isAllowedCjImageUrl } from "@/lib/cj/images";

const png = () => sharp({ create: { width: 2400, height: 1200, channels: 3, background: "#3366cc" } }).png().withMetadata({ exif: { IFD0: { Copyright: "CJ supplier" } } }).toBuffer();
const fakeFetch = (body: Buffer | string, url?: string, status = 200): typeof fetch => async (input) => {
  const response = new Response(typeof body === "string" ? body : new Uint8Array(body), { status, headers: { "content-type": "image/png" } });
  Object.defineProperty(response, "url", { value: url ?? String(input) });
  return response;
};

test("CJ images: only HTTPS CJ image hosts are downloaded (no SSRF)", () => {
  assert.equal(isAllowedCjImageUrl("https://cf.cjdropshipping.com/quick/product/a.jpg"), true);
  assert.equal(isAllowedCjImageUrl("https://cc-west-usa.oss-us-west-1.aliyuncs.com/2021/a.png"), true);
  for (const bad of ["http://cf.cjdropshipping.com/a.jpg", "https://evil.com/a.jpg", "https://cjdropshipping.com.evil.com/a.jpg", "https://user:pw@cf.cjdropshipping.com/a.jpg", "https://169.254.169.254/latest", "file:///etc/passwd", "https://cf.cjdropshipping.com:8443/a.jpg"]) assert.equal(isAllowedCjImageUrl(bad), false, bad);
});

test("CJ images: re-encoded to WebP ≤ 1600 px with metadata stripped", async () => {
  const stored = await downloadCjImage("https://cf.cjdropshipping.com/quick/product/a.jpg", fakeFetch(await png()));
  assert.equal(stored.contentType, "image/webp");
  assert.equal(stored.width, 1600);
  assert.equal(stored.height, 800);
  const meta = await sharp(Buffer.from(stored.data)).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.exif, undefined);
});

test("CJ images: rejects other hosts, bad redirects, HTTP errors and non-images", async () => {
  const image = await png();
  await assert.rejects(downloadCjImage("https://evil.com/a.jpg", fakeFetch(image)), /not an allowed/);
  await assert.rejects(downloadCjImage("https://cf.cjdropshipping.com/a.jpg", fakeFetch(image, "https://evil.com/x.jpg")), /redirected/);
  await assert.rejects(downloadCjImage("https://cf.cjdropshipping.com/a.jpg", fakeFetch(image, undefined, 404)), /HTTP 404/);
  await assert.rejects(downloadCjImage("https://cf.cjdropshipping.com/a.jpg", fakeFetch("<html>not an image</html>")));
});
