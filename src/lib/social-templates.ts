import { xWeightedLength } from "@/lib/x-client";

export type SocialPlatformKey = "FACEBOOK_PAGE" | "INSTAGRAM" | "X";
export type SocialTemplateKindKey = "POST" | "PRODUCT" | "SALE";

export const templatePlaceholders = ["title", "price", "sale_price", "original_price", "discount_percent", "brand", "vendor", "category", "link"] as const;
export type TemplatePlaceholder = (typeof templatePlaceholders)[number];
export type TemplateValues = Partial<Record<TemplatePlaceholder, string>>;

export const captionLimits: Record<SocialPlatformKey, { characters: number; hashtags: number }> = {
  FACEBOOK_PAGE: { characters: 5000, hashtags: 10 },
  INSTAGRAM: { characters: 2200, hashtags: 30 },
  // X counts each link as 23 characters; see captionLength.
  X: { characters: 280, hashtags: 5 }
};

/** Caption length as the platform counts it. */
export const captionLength = (caption: string, platform: SocialPlatformKey) => platform === "X" ? xWeightedLength(caption) : caption.length;

const saleOnly: TemplatePlaceholder[] = ["sale_price", "original_price", "discount_percent"];
const placeholderPattern = /\{\{\s*([a-z_]+)\s*\}\}/g;

export function normalizeHashtags(tags: string[]) {
  const seen = new Set<string>();
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
    if (tag) seen.add(tag.slice(0, 60));
  }
  return [...seen];
}

// Returns problems that make a template unusable. Sale placeholders are only valid in SALE templates, which are rendered only for discounted products.
export function validateTemplateBody(body: string, kind: SocialTemplateKindKey) {
  const problems: string[] = [];
  if (!body.trim()) problems.push("The template body is empty.");
  if (body.length > 1800) problems.push("The template body must be 1,800 characters or fewer.");
  const used = new Set<string>();
  for (const match of body.matchAll(placeholderPattern)) used.add(match[1]);
  const unknown = [...used].filter((name) => !(templatePlaceholders as readonly string[]).includes(name));
  if (unknown.length) problems.push(`Unknown placeholders: ${unknown.map((name) => `{{${name}}}`).join(", ")}.`);
  if (kind !== "SALE") {
    const sale = saleOnly.filter((name) => used.has(name));
    if (sale.length) problems.push(`${sale.map((name) => `{{${name}}}`).join(", ")} can only be used in sale templates.`);
  }
  if (kind === "SALE" && !used.has("sale_price") && !used.has("discount_percent")) problems.push("Sale templates must include {{sale_price}} or {{discount_percent}}.");
  if (kind !== "POST" && !used.has("title")) problems.push("Product and sale templates must include {{title}}.");
  return problems;
}

export type RenderResult = { caption: string; warnings: string[]; errors: string[] };

// Instagram captions cannot hold clickable links, so {{link}} becomes a link-in-bio pointer there.
export function renderTemplate(
  template: { body: string; hashtags: string[]; kind: SocialTemplateKindKey },
  values: TemplateValues,
  platform: SocialPlatformKey
): RenderResult {
  const errors = validateTemplateBody(template.body, template.kind);
  const warnings: string[] = [];
  if (errors.length) return { caption: "", warnings, errors };
  const resolved: TemplateValues = { ...values };
  if (platform === "INSTAGRAM" && resolved.link) resolved.link = "Link in bio";
  const missing = new Set<string>();
  let body = template.body.replace(placeholderPattern, (_all, name: TemplatePlaceholder) => {
    const value = resolved[name]?.trim();
    if (!value) { missing.add(name); return ""; }
    return value;
  });
  if (missing.size) errors.push(`No value is available for ${[...missing].map((name) => `{{${name}}}`).join(", ")}.`);
  body = body.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  const limit = captionLimits[platform];
  let tags = normalizeHashtags(template.hashtags);
  if (tags.length > limit.hashtags) {
    warnings.push(`Only the first ${limit.hashtags} hashtags were kept.`);
    tags = tags.slice(0, limit.hashtags);
  }
  const tagLine = tags.map((tag) => `#${tag}`).join(" ");
  const suffix = tagLine ? `\n\n${tagLine}` : "";
  const room = limit.characters - captionLength(suffix, platform);
  if (captionLength(body, platform) > room) {
    while (body.length && captionLength(`${body}…`, platform) > room) body = body.slice(0, -1);
    body = `${body.trimEnd()}…`;
    warnings.push(`The caption was shortened to fit the ${limit.characters.toLocaleString("en-US")} character limit.`);
  }
  return { caption: errors.length ? "" : `${body}${suffix}`, warnings, errors };
}

export function checkCaption(caption: string, platform: SocialPlatformKey) {
  const limit = captionLimits[platform];
  const problems: string[] = [];
  if (!caption.trim()) problems.push("The caption is empty.");
  if (captionLength(caption, platform) > limit.characters) problems.push(`The caption must be ${limit.characters.toLocaleString("en-US")} characters or fewer.`);
  const tags = caption.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  if (tags.length > limit.hashtags) problems.push(`Use at most ${limit.hashtags} hashtags.`);
  return problems;
}

export const defaultTemplates: Array<{ name: string; kind: SocialTemplateKindKey; platform: "ANY" | "FACEBOOK_PAGE" | "INSTAGRAM"; body: string; hashtags: string[] }> = [
  { name: "Product spotlight", kind: "PRODUCT", platform: "ANY", body: "New on GramerBazaar: {{title}} from {{vendor}}.\n\nOnly {{price}}.\n\nShop now: {{link}}", hashtags: ["GramerBazaar", "ShopSmall"] },
  { name: "Brand feature", kind: "PRODUCT", platform: "ANY", body: "Meet {{brand}}: {{title}} for {{price}}.\n\n{{link}}", hashtags: ["GramerBazaar", "MadeInUSA"] },
  { name: "Sale announcement", kind: "SALE", platform: "ANY", body: "SALE: {{title}} is now {{sale_price}} (was {{original_price}}, save {{discount_percent}}%).\n\nGrab it: {{link}}", hashtags: ["GramerBazaar", "Sale"] },
  { name: "General update", kind: "POST", platform: "ANY", body: "Discover independent U.S. vendors on GramerBazaar.\n\n{{link}}", hashtags: ["GramerBazaar"] }
];
