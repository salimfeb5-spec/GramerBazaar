/**
 * Downloads CJ product images and re-encodes them so the storefront only ever serves images from
 * GramerBazaar (/api/products/:id/media/:mediaId). CJ image URLs are never stored on products.
 * - HTTPS only, CJ image hosts only (no arbitrary URLs → no SSRF), 10 MB cap, 20 s timeout.
 * - Re-encoded with sharp to WebP ≤ 1600 px: strips EXIF/metadata and anything embedded.
 */
import sharp from "sharp";

const ALLOWED_HOST_SUFFIXES = [".cjdropshipping.com", ".cjdropshipping.cn", ".aliyuncs.com", ".alicdn.com"];
const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;
const MAX_STORED_BYTES = 4.5 * 1024 * 1024;

export function isAllowedCjImageUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
    const host = url.hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) || host === suffix.slice(1));
  } catch {
    return false;
  }
}

export type StoredImage = { data: Uint8Array<ArrayBuffer>; contentType: "image/webp"; width: number; height: number };

export async function downloadCjImage(url: string, fetchImpl: typeof fetch = fetch): Promise<StoredImage> {
  if (!isAllowedCjImageUrl(url)) throw new Error("Image URL is not an allowed CJ image host.");
  const response = await fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(20_000), cache: "no-store" });
  if (!response.ok) throw new Error(`Image download failed (HTTP ${response.status}).`);
  if (response.url && !isAllowedCjImageUrl(response.url)) throw new Error("Image redirected to a host that is not allowed.");
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_DOWNLOAD_BYTES) throw new Error("Image is larger than 10 MB.");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_DOWNLOAD_BYTES) throw new Error("Image is empty or larger than 10 MB.");
  let quality = 82;
  for (;;) {
    const { data, info } = await sharp(bytes, { failOn: "error", limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .webp({ quality })
      .toBuffer({ resolveWithObject: true });
    if (data.length <= MAX_STORED_BYTES || quality <= 50) {
      if (data.length > MAX_STORED_BYTES) throw new Error("Image is too large even after compression.");
      return { data: new Uint8Array(data), contentType: "image/webp", width: info.width, height: info.height };
    }
    quality -= 15;
  }
}
