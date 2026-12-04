/**
 * Downloads CJ product images and re-encodes them so the storefront only ever serves images from
 * GramerBazaar (/api/products/:id/media/:mediaId). CJ image URLs are never stored on products.
 * - HTTPS only, CJ image hosts only (no arbitrary URLs → no SSRF), 10 MB cap, 20 s timeout.
 * - Re-encoded with sharp to WebP ≤ 1600 px: strips EXIF/metadata and anything embedded.
 */
import sharp from "sharp";

export { isAllowedCjImageUrl } from "@/lib/supplier-media";
import { isAllowedCjImageUrl } from "@/lib/supplier-media";

const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;
const MAX_STORED_BYTES = 4.5 * 1024 * 1024;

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

// ---- Product videos ----------------------------------------------------------------------------
// CJ video files need this Referer. Videos are cached in GramerBazaar's database when small enough
// (CJ asks integrators not to hot-link their video URLs); larger ones are streamed through
// /api/products/:id/media/:mediaId so customers never see a CJ URL.

export { SUPPLIER_VIDEO_REFERER as CJ_VIDEO_REFERER } from "@/lib/supplier-media";
import { SUPPLIER_VIDEO_REFERER as CJ_VIDEO_REFERER } from "@/lib/supplier-media";

export function cjVideoMaxStoredBytes(env: Record<string, string | undefined> = process.env) {
  const mb = Number(env.CJ_VIDEO_MAX_STORED_MB ?? 8);
  return Math.round((Number.isFinite(mb) && mb >= 0 ? Math.min(mb, 40) : 8) * 1024 * 1024);
}

export type StoredVideo = { data: Uint8Array<ArrayBuffer>; contentType: "video/mp4" } | { data: null; contentType: "video/mp4"; reason: string };

/** Downloads an MP4 up to `maxBytes`. Returns data: null (with a reason) when it is larger, so the caller streams it instead. */
export async function downloadCjVideo(url: string, maxBytes = cjVideoMaxStoredBytes(), fetchImpl: typeof fetch = fetch): Promise<StoredVideo> {
  if (!isAllowedCjImageUrl(url)) throw new Error("Video URL is not an allowed CJ host.");
  if (maxBytes <= 0) return { data: null, contentType: "video/mp4", reason: "video caching disabled" };
  const response = await fetchImpl(url, { headers: { Referer: CJ_VIDEO_REFERER }, redirect: "follow", signal: AbortSignal.timeout(45_000), cache: "no-store" });
  if (!response.ok || !response.body) throw new Error(`Video download failed (HTTP ${response.status}).`);
  if (response.url && !isAllowedCjImageUrl(response.url)) throw new Error("Video redirected to a host that is not allowed.");
  const type = (response.headers.get("content-type") ?? "").toLowerCase();
  if (type && !type.startsWith("video/mp4") && !type.startsWith("application/octet-stream")) throw new Error(`Video is not an MP4 (${type}).`);
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > maxBytes) {
    await response.body.cancel().catch(() => undefined);
    return { data: null, contentType: "video/mp4", reason: `larger than ${Math.round(maxBytes / 1048576)} MB` };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { data: null, contentType: "video/mp4", reason: `larger than ${Math.round(maxBytes / 1048576)} MB` };
    }
    chunks.push(value);
  }
  if (!size) throw new Error("Video is empty.");
  const data = new Uint8Array(new ArrayBuffer(size));
  let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  // MP4 files carry an "ftyp" box at byte 4.
  if (String.fromCharCode(...data.slice(4, 8)) !== "ftyp") throw new Error("Downloaded file is not an MP4 video.");
  return { data, contentType: "video/mp4" };
}
