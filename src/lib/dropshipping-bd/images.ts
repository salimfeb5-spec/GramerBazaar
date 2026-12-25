/** Supplier image download → WebP stored in GramerBazaar (customers never load supplier URLs). Own copy, independent of other integrations. */
import sharp from "sharp";

const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;
const MAX_STORED_BYTES = 1.5 * 1024 * 1024;

/** HTTPS image URL on a public host (no IP literals, localhost or internal names). */
export function isSafeImageUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
    const host = url.hostname.toLowerCase();
    if (!host.includes(".") || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) return false;
    return true;
  } catch {
    return false;
  }
}

export type StoredImage = { data: Uint8Array<ArrayBuffer>; contentType: "image/webp"; width: number; height: number };

/** Downloads a supplier image and stores it as WebP (≤1600 px, ≤1.5 MB) so customers never load supplier URLs. */
export async function downloadSupplierImage(url: string, fetchImpl: typeof fetch = fetch): Promise<StoredImage> {
  if (!isSafeImageUrl(url)) throw new Error("Image URL is not an allowed public HTTPS address.");
  const response = await fetchImpl(url, {
    redirect: "follow", signal: AbortSignal.timeout(20_000), cache: "no-store",
    headers: { "User-Agent": "Mozilla/5.0 (compatible; GramerBazaar/1.0; +https://gramerbazaar.com)", Accept: "image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8" }
  });
  if (!response.ok) throw new Error(`Image download failed (HTTP ${response.status}).`);
  if (response.url && !isSafeImageUrl(response.url)) throw new Error("Image redirected to an address that is not allowed.");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_DOWNLOAD_BYTES) throw new Error("Image is empty or larger than 10 MB.");
  for (let quality = 80; ; quality -= 15) {
    const { data, info } = await sharp(bytes, { failOn: "error", limitInputPixels: 40_000_000 })
      .rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality })
      .toBuffer({ resolveWithObject: true });
    if (data.length <= MAX_STORED_BYTES || quality <= 50) {
      if (data.length > MAX_STORED_BYTES) throw new Error("Image is too large even after compression.");
      const out = new Uint8Array(new ArrayBuffer(data.length));
      out.set(data);
      return { data: out, contentType: "image/webp", width: info.width, height: info.height };
    }
  }
}
