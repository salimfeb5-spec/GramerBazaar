/**
 * Admin → Homepage management → Home Page Settings (stored in SiteSetting, no code change needed).
 *   home.video.url       "Homepage / Login Page Video URL" (Master Admin); shown left of the login form
 *   home.video.enabled   kept in sync with the URL ("true" when a valid YouTube URL is saved)
 *   home.featuredSlots   JSON array of 15 product ids (or null) for the homepage Featured grid
 */
import { prisma } from "@/lib/prisma";
import { youtubeEmbedUrl, youtubeVideoId } from "@/lib/youtube";

export { youtubeEmbedUrl, youtubeVideoId };

export const FEATURED_SLOT_COUNT = 15;
const KEYS = { videoUrl: "home.video.url", videoEnabled: "home.video.enabled", featuredSlots: "home.featuredSlots" } as const;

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
  // Admin → Homepage → "Homepage / Login Page Video URL": the video shows whenever a valid YouTube URL is
  // saved; an empty URL hides it. (enabled is kept in sync with the URL by saveHomeVideo.)
  return { url, enabled, id, embedUrl: id ? youtubeEmbedUrl(id) : null, visible: Boolean(id) };
}

export async function saveHomeVideo(input: { url: string; enabled: boolean }) {
  input = { url: input.url, enabled: Boolean(youtubeVideoId(input.url)) };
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
