/**
 * Admin → Homepage management → Home Page Settings (stored in SiteSetting, no code change needed).
 *   home.video.url       YouTube URL pasted by the admin
 *   home.video.enabled   "true" / "false"
 *   home.featuredSlots   JSON array of 15 product ids (or null) for the homepage Featured grid
 */
import { prisma } from "@/lib/prisma";

export const FEATURED_SLOT_COUNT = 15;
const KEYS = { videoUrl: "home.video.url", videoEnabled: "home.video.enabled", featuredSlots: "home.featuredSlots" } as const;

/**
 * YouTube video id from any common URL form (watch, youtu.be, shorts, embed, live, m./music.),
 * or from a bare 11-character id. Anything else → null.
 */
export function youtubeVideoId(input: string | null | undefined): string | null {
  const value = (input ?? "").trim();
  if (!value) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`); } catch { return null; }
  const host = url.hostname.replace(/^(www|m|music)\./, "").toLowerCase();
  let id: string | null = null;
  if (host === "youtu.be") id = url.pathname.split("/")[1] ?? null;
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else {
      const match = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
      id = match?.[1] ?? null;
    }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

export function youtubeEmbedUrl(id: string) {
  return `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1`;
}

export function normaliseSlots(value: unknown): Array<string | null> {
  const list = Array.isArray(value) ? value : [];
  return Array.from({ length: FEATURED_SLOT_COUNT }, (_, index) => {
    const entry = list[index];
    return typeof entry === "string" && entry.trim() ? entry.trim() : null;
  });
}

async function readSettings(keys: string[]) {
  if (!process.env.DATABASE_URL) return new Map<string, string>();
  try {
    const rows = await prisma.siteSetting.findMany({ where: { key: { in: keys } } });
    return new Map(rows.map((row) => [row.key, row.value]));
  } catch {
    return new Map<string, string>();
  }
}

export async function getHomeVideo() {
  const settings = await readSettings([KEYS.videoUrl, KEYS.videoEnabled]);
  const url = settings.get(KEYS.videoUrl) ?? "";
  const enabled = settings.get(KEYS.videoEnabled) === "true";
  const id = youtubeVideoId(url);
  return { url, enabled, id, embedUrl: id ? youtubeEmbedUrl(id) : null, visible: Boolean(enabled && id) };
}

export async function saveHomeVideo(input: { url: string; enabled: boolean }) {
  await prisma.$transaction([
    prisma.siteSetting.upsert({ where: { key: KEYS.videoUrl }, create: { key: KEYS.videoUrl, value: input.url }, update: { value: input.url } }),
    prisma.siteSetting.upsert({ where: { key: KEYS.videoEnabled }, create: { key: KEYS.videoEnabled, value: String(input.enabled) }, update: { value: String(input.enabled) } })
  ]);
}

export async function getFeaturedSlots() {
  const settings = await readSettings([KEYS.featuredSlots]);
  try { return normaliseSlots(JSON.parse(settings.get(KEYS.featuredSlots) ?? "[]")); } catch { return normaliseSlots([]); }
}

/** Saves one slot (or all), and keeps Product.isFeatured (the storefront "Featured" badge) in step with the slots. */
export async function saveFeaturedSlot(index: number, productId: string | null) {
  const slots = await getFeaturedSlots();
  slots[index] = productId;
  const ids = [...new Set(slots.filter((id): id is string => Boolean(id)))];
  await prisma.$transaction([
    prisma.siteSetting.upsert({ where: { key: KEYS.featuredSlots }, create: { key: KEYS.featuredSlots, value: JSON.stringify(slots) }, update: { value: JSON.stringify(slots) } }),
    prisma.product.updateMany({ where: { isFeatured: true, id: { notIn: ids } }, data: { isFeatured: false } }),
    ...(ids.length ? [prisma.product.updateMany({ where: { id: { in: ids } }, data: { isFeatured: true } })] : [])
  ]);
  return slots;
}

/** Clears slots that point at products being unpublished or deleted. */
export async function removeFromFeaturedSlots(productIds: string[]) {
  const slots = await getFeaturedSlots();
  if (!slots.some((id) => id && productIds.includes(id))) return;
  const next = slots.map((id) => (id && productIds.includes(id) ? null : id));
  await prisma.siteSetting.update({ where: { key: KEYS.featuredSlots }, data: { value: JSON.stringify(next) } });
}
