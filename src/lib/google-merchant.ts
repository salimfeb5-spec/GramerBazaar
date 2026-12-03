import { z } from "zod";
import { isPublicProductStatus, type ProductStatus } from "@/lib/product-status";
import { imageUrl } from "@/lib/catalog";
import { productImageUrl } from "@/lib/media-urls";
import { htmlToPlainText } from "@/lib/rich-text-plain";
import { MARKET_COUNTRY, MARKET_CURRENCY } from "@/lib/market";

export const merchantSettingsKey = "google_merchant_settings";
export const merchantStatusKey = "google_merchant_status";

export const genders = ["male", "female", "unisex"] as const;
export const ageGroups = ["adult", "kids", "toddler", "infant"] as const;
export type Gender = (typeof genders)[number];
export type AgeGroup = (typeof ageGroups)[number];
export const isGender = (value: unknown): value is Gender => typeof value === "string" && (genders as readonly string[]).includes(value);
export const isAgeGroup = (value: unknown): value is AgeGroup => typeof value === "string" && (ageGroups as readonly string[]).includes(value);

const categoryValue = z.string().trim().max(250).refine(
  (value) => value === "" || /^\d{1,7}$/.test(value) || /^[A-Za-z0-9&,'’ -]+( > [A-Za-z0-9&,'’ -]+)*$/.test(value),
  "Use a Google category ID or a full path such as Apparel & Accessories > Clothing."
);

export const merchantSettingsSchema = z.object({
  merchantId: z.string().trim().regex(/^(\d{5,15})?$/, "Merchant ID must be 5-15 digits."),
  accountStatus: z.enum(["NOT_CONNECTED", "PENDING_VERIFICATION", "ACTIVE", "SUSPENDED"]),
  feedEnabled: z.boolean(),
  defaultBrand: z.string().trim().max(70),
  targetCountry: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  categoryMap: z.record(z.string().min(1).max(60), categoryValue),
  apparelDefaults: z.record(z.string().min(1).max(60), z.object({
    gender: z.enum(genders).or(z.literal("")),
    ageGroup: z.enum(ageGroups).or(z.literal(""))
  }).strict()).default({})
}).strict();

export type MerchantSettings = z.infer<typeof merchantSettingsSchema>;

export const defaultMerchantSettings: MerchantSettings = {
  merchantId: "",
  accountStatus: "NOT_CONNECTED",
  feedEnabled: true,
  defaultBrand: "",
  targetCountry: MARKET_COUNTRY,
  currency: MARKET_CURRENCY,
  categoryMap: {},
  apparelDefaults: {}
};

export function parseMerchantSettings(value: string | null | undefined): MerchantSettings {
  if (!value) return defaultMerchantSettings;
  try {
    const parsed = merchantSettingsSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : defaultMerchantSettings;
  } catch {
    return defaultMerchantSettings;
  }
}

export const googleCategories = [
  "Apparel & Accessories > Clothing",
  "Apparel & Accessories > Clothing Accessories",
  "Apparel & Accessories > Shoes",
  "Apparel & Accessories > Jewelry",
  "Apparel & Accessories > Handbags, Wallets & Cases",
  "Arts & Entertainment > Hobbies & Creative Arts",
  "Arts & Entertainment > Party & Celebration",
  "Baby & Toddler",
  "Electronics",
  "Food, Beverages & Tobacco > Food Items",
  "Food, Beverages & Tobacco > Beverages",
  "Furniture",
  "Health & Beauty > Health Care",
  "Health & Beauty > Personal Care",
  "Health & Beauty > Personal Care > Cosmetics",
  "Home & Garden > Decor",
  "Home & Garden > Kitchen & Dining",
  "Home & Garden > Linens & Bedding",
  "Luggage & Bags",
  "Media > Books",
  "Office Supplies",
  "Pet Supplies",
  "Religious & Ceremonial",
  "Sporting Goods",
  "Toys & Games"
] as const;

const categoryKeywords: Array<[RegExp, (typeof googleCategories)[number]]> = [
  [/jewel|ornament/i, "Apparel & Accessories > Jewelry"],
  [/shoe|sandal|footwear/i, "Apparel & Accessories > Shoes"],
  [/handbag|purse|wallet/i, "Apparel & Accessories > Handbags, Wallets & Cases"],
  [/cloth|saree|sari|kurta|kurti|dress|fashion|apparel|shirt|wear|panjabi|lehenga/i, "Apparel & Accessories > Clothing"],
  [/beverage|drink|tea|coffee|juice/i, "Food, Beverages & Tobacco > Beverages"],
  [/grocer|food|spice|snack|rice|sweet|pickle|lentil|dal\b/i, "Food, Beverages & Tobacco > Food Items"],
  [/electronic|phone|gadget|computer|audio/i, "Electronics"],
  [/cosmetic|beauty|makeup|skin|hair/i, "Health & Beauty > Personal Care > Cosmetics"],
  [/health|wellness|ayurved/i, "Health & Beauty > Health Care"],
  [/kitchen|cook|dining/i, "Home & Garden > Kitchen & Dining"],
  [/bedding|linen/i, "Home & Garden > Linens & Bedding"],
  [/home|decor|garden/i, "Home & Garden > Decor"],
  [/furniture/i, "Furniture"],
  [/toy|game/i, "Toys & Games"],
  [/baby|kid|toddler/i, "Baby & Toddler"],
  [/book|media|magazine/i, "Media > Books"],
  [/art|craft|hobby/i, "Arts & Entertainment > Hobbies & Creative Arts"],
  [/wedding|party|celebrat|gift/i, "Arts & Entertainment > Party & Celebration"],
  [/religio|prayer|puja/i, "Religious & Ceremonial"],
  [/bag|luggage/i, "Luggage & Bags"],
  [/sport|fitness/i, "Sporting Goods"],
  [/pet/i, "Pet Supplies"],
  [/office|stationery/i, "Office Supplies"]
];

export function suggestGoogleCategory(categoryName: string) {
  return categoryKeywords.find(([pattern]) => pattern.test(categoryName))?.[1] ?? null;
}

type Numeric = number | string | { toString(): string };

const apparelCategoryIds = new Set(["166", "1604", "187", "212"]);
export function isApparelCategory(category: string | null | undefined) {
  const value = category?.trim();
  if (!value) return false;
  if (/^\d+$/.test(value)) return apparelCategoryIds.has(value);
  return /^Apparel & Accessories/.test(value) && !/Jewelry|Handbags/.test(value);
}

export type MerchantProductRow = {
  id: string;
  name: string;
  slug: string;
  description: string;
  price: Numeric;
  compareAt: Numeric | null;
  currency: string;
  image: string;
  images: string[];
  stock: number;
  status: ProductStatus;
  isActive: boolean;
  isApproved: boolean;
  approvalStatus: "PENDING" | "APPROVED" | "REJECTED";
  rejectionReason: string | null;
  adultContentMatches: string[];
  brand: string | null;
  gender?: string | null;
  ageGroup?: string | null;
  sku: string | null;
  barcode: string | null;
  shippingWeight: Numeric | null;
  shippingIncluded: boolean;
  category: { id: string; name: string; slug: string };
  vendor: { name: string; slug: string; isApproved: boolean } | null;
  media: Array<{ id: string; type: string; position: number }>;
  productVariants: Array<{ id: string; size: string; color: string; stock: number }>;
};

export type IssueSeverity = "error" | "warning" | "info";
export type MerchantIssue = { code: string; severity: IssueSeverity; message: string; recommendation: string };
export type MerchantStatusKind = "EXPORTED" | "PENDING" | "REJECTED";

export type FeedItem = {
  id: string;
  item_group_id?: string;
  title: string;
  description: string;
  link: string;
  image_link: string;
  additional_image_link: string[];
  availability: "in_stock" | "out_of_stock";
  price: string;
  sale_price?: string;
  condition: "new";
  brand: string;
  gtin?: string;
  mpn?: string;
  sku?: string;
  identifier_exists?: "no";
  google_product_category?: string;
  product_type: string;
  vendor_name?: string;
  shipping_weight?: string;
  free_shipping_country?: string;
  size?: string;
  color?: string;
  gender?: Gender;
  age_group?: AgeGroup;
  country: string;
  currency: string;
};

export type MerchantContext = { baseUrl: string; settings: MerchantSettings };
export type MerchantEvaluation = { status: MerchantStatusKind; issues: MerchantIssue[]; items: FeedItem[] };

const issue = (code: string, severity: IssueSeverity, message: string, recommendation: string): MerchantIssue => ({ code, severity, message, recommendation });
const num = (value: Numeric | null | undefined) => value === null || value === undefined ? NaN : Number(value.toString());
const clean = (text: string) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");

export function isValidGtin(value: string | null | undefined) {
  if (!value || !/^\d+$/.test(value) || ![8, 12, 13, 14].includes(value.length)) return false;
  const digits = value.split("").map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

function resolveImage(row: MerchantProductRow, raw: string, index: number, baseUrl: string) {
  if (!/^(https?:\/\/|\/(?!\/)|data:|photo-)/i.test(raw.trim())) return null;
  const mediaId = row.media.filter((media) => media.type === "IMAGE")[index]?.id;
  const resolved = imageUrl(productImageUrl(row.id, raw.trim(), index, mediaId));
  const absolute = resolved.startsWith("/") ? `${baseUrl}${resolved}` : resolved;
  try {
    const url = new URL(absolute);
    if (!["http:", "https:"].includes(url.protocol) || absolute.length > 2000) return null;
    if (["localhost", "127.0.0.1", "::1"].includes(url.hostname) || /placeholder-product/.test(url.pathname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function evaluateProduct(row: MerchantProductRow, context: MerchantContext): MerchantEvaluation {
  const { baseUrl, settings } = context;
  if (row.approvalStatus === "REJECTED") {
    return { status: "REJECTED", items: [], issues: [issue("MARKETPLACE_REJECTED", "error", `Rejected during marketplace review${row.rejectionReason ? `: ${row.rejectionReason}` : "."}`, "Ask the vendor to correct the product and resubmit it.")] };
  }
  if (row.adultContentMatches.length) {
    return { status: "REJECTED", items: [], issues: [issue("ADULT_CONTENT", "error", "Flagged for adult content, which Google Shopping does not allow.", "Keep this product out of the feed or remove the flagged content.")] };
  }
  const pending: MerchantIssue[] = [];
  if (row.approvalStatus === "PENDING" || !row.isApproved) pending.push(issue("AWAITING_APPROVAL", "info", "Awaiting marketplace approval.", "Approve the product to include it in the feed."));
  if (!isPublicProductStatus(row.status) || !row.isActive) pending.push(issue("NOT_PUBLISHED", "info", "The product is a draft, hidden, suspended or inactive.", "Publish the product to include it in the feed."));
  if (row.vendor && !row.vendor.isApproved) pending.push(issue("VENDOR_NOT_APPROVED", "info", "The vendor is not approved yet.", "Approve the vendor to include its products."));
  if (pending.length) return { status: "PENDING", items: [], issues: pending };

  const issues: MerchantIssue[] = [];
  let title = clean(row.name).replace(/\s+/g, " ").trim();
  if (!title) issues.push(issue("MISSING_TITLE", "error", "Product name is missing.", "Add a descriptive product name."));
  if (title.length > 150) {
    title = `${title.slice(0, 149).trimEnd()}…`;
    issues.push(issue("TITLE_TRUNCATED", "warning", "Title exceeds 150 characters and was shortened.", "Use a title of 150 characters or fewer."));
  }
  let description = clean(htmlToPlainText(row.description)).trim();
  if (!description) issues.push(issue("MISSING_DESCRIPTION", "error", "Product description is missing.", "Add a description of the product."));
  else if (description.length < 20) issues.push(issue("SHORT_DESCRIPTION", "warning", "Description is very short.", "Describe materials, size and use in at least a few sentences."));
  if (description.length > 5000) {
    description = description.slice(0, 4999).trimEnd();
    issues.push(issue("DESCRIPTION_TRUNCATED", "warning", "Description exceeds 5,000 characters and was shortened.", "Shorten the description."));
  }

  const price = num(row.price);
  if (!Number.isFinite(price) || price <= 0) issues.push(issue("INVALID_PRICE", "error", "Price must be greater than zero.", "Set a valid price."));
  const compareAt = num(row.compareAt);
  const hasSale = Number.isFinite(price) && price > 0 && Number.isFinite(compareAt) && compareAt > price;
  if (row.compareAt !== null && (!Number.isFinite(compareAt) || compareAt <= 0)) issues.push(issue("INVALID_SALE_PRICE", "warning", "Compare-at price is invalid and was ignored.", "Fix or clear the compare-at price."));
  const currency = /^[A-Za-z]{3}$/.test(row.currency) ? row.currency.toUpperCase() : settings.currency;
  const money = (value: number) => `${value.toFixed(2)} ${currency}`;

  const variants = row.productVariants;
  if (!Number.isInteger(row.stock) || row.stock < 0 || variants.some((variant) => !Number.isInteger(variant.stock) || variant.stock < 0)) {
    issues.push(issue("INVALID_AVAILABILITY", "error", "Inventory quantity is invalid.", "Correct the stock quantity."));
  }

  const categoryName = row.category.name.trim();
  if (!categoryName) issues.push(issue("MISSING_CATEGORY", "error", "Product has no category.", "Assign a category."));
  const googleCategory = settings.categoryMap[row.category.id]?.trim() || undefined;
  if (categoryName && !googleCategory) issues.push(issue("UNMAPPED_CATEGORY", "warning", `Category "${categoryName}" is not mapped to a Google product category.`, "Map the category in Merchant Center settings."));

  const rawImages = [...new Set((row.images.length ? row.images : [row.image]).map((image) => image?.trim()).filter(Boolean))];
  const images = rawImages.map((raw, index) => resolveImage(row, raw, index, baseUrl)).filter((url): url is string => url !== null);
  if (!rawImages.length) issues.push(issue("MISSING_IMAGE", "error", "Product has no image.", "Upload at least one image."));
  else if (!images.length) issues.push(issue("INVALID_IMAGE", "error", "No usable public image URL (placeholder, local or malformed).", "Upload a real product image."));
  else if (images.length < rawImages.length) issues.push(issue("INVALID_IMAGE", "warning", "Some image URLs are not usable and were skipped.", "Replace the broken images."));

  const brandText = row.brand?.trim();
  const brand = brandText || row.vendor?.name.trim() || settings.defaultBrand || "GramerBazaar";
  if (!brandText) issues.push(issue("MISSING_BRAND", "warning", `Brand is missing; "${brand}" was used.`, "Enter the product brand."));
  const gtin = isValidGtin(row.barcode) ? row.barcode! : undefined;
  if (!row.barcode) issues.push(issue("MISSING_GTIN", "info", "No barcode (GTIN) is set.", "Add a UPC/EAN barcode when the product has one."));
  else if (!gtin) issues.push(issue("INVALID_GTIN", "warning", "Barcode is not a valid GTIN and was omitted.", "Enter a valid 8, 12, 13 or 14 digit GTIN."));
  const apparel = isApparelCategory(googleCategory ?? suggestGoogleCategory(categoryName));
  const fallback = settings.apparelDefaults[row.category.id];
  const gender = isGender(row.gender) ? row.gender : isGender(fallback?.gender) ? fallback.gender : undefined;
  const ageGroup = isAgeGroup(row.ageGroup) ? row.ageGroup : isAgeGroup(fallback?.ageGroup) ? fallback.ageGroup : undefined;
  if (apparel && !gender) issues.push(issue("MISSING_GENDER", "warning", "Apparel product has no gender; Google requires it for clothing and shoes.", "Select male, female or unisex on the product or set a category default."));
  if (apparel && !ageGroup) issues.push(issue("MISSING_AGE_GROUP", "warning", "Apparel product has no age group; Google requires it for clothing and shoes.", "Select adult, kids, toddler or infant on the product or set a category default."));
  const mpn = row.sku?.trim() || undefined;
  const weight = num(row.shippingWeight);
  if (!Number.isFinite(weight) || weight <= 0) issues.push(issue("MISSING_WEIGHT", "info", "Shipping weight is missing.", "Add the package weight."));

  if (issues.some((entry) => entry.severity === "error")) return { status: "REJECTED", items: [], issues };

  const link = `${baseUrl}/products/${encodeURIComponent(row.slug)}`;
  const base = {
    title,
    description,
    link,
    image_link: images[0],
    additional_image_link: images.slice(1, 11),
    condition: "new" as const,
    brand,
    ...(gtin ? { gtin } : {}),
    ...(mpn ? { mpn } : {}),
    ...(!gtin && !mpn ? { identifier_exists: "no" as const } : {}),
    ...(googleCategory ? { google_product_category: googleCategory } : {}),
    ...(apparel && gender ? { gender } : {}),
    ...(apparel && ageGroup ? { age_group: ageGroup } : {}),
    product_type: categoryName,
    ...(row.vendor ? { vendor_name: row.vendor.name } : {}),
    ...(Number.isFinite(weight) && weight > 0 ? { shipping_weight: `${weight} g` } : {}),
    ...(row.shippingIncluded ? { free_shipping_country: settings.targetCountry } : {}),
    country: settings.targetCountry,
    currency
  };
  const priced = hasSale ? { price: money(compareAt), sale_price: money(price) } : { price: money(price) };
  const out = row.status === "SOLD";
  const items: FeedItem[] = variants.length
    ? variants.slice(0, 10).map((variant) => ({
      ...base,
      ...priced,
      id: variant.id,
      item_group_id: row.id,
      sku: mpn,
      size: variant.size,
      color: variant.color,
      availability: out || variant.stock <= 0 ? "out_of_stock" as const : "in_stock" as const
    }))
    : [{ ...base, ...priced, id: row.id, sku: mpn, availability: out || row.stock <= 0 ? "out_of_stock" as const : "in_stock" as const }];
  return { status: "EXPORTED", items, issues };
}

const xmlInvalid = /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD]/g;
const xmlEscape = (value: string) => value.replace(xmlInvalid, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export const feedFormats = ["xml", "json", "csv"] as const;
export type FeedFormat = (typeof feedFormats)[number];

export function feedHeader(format: FeedFormat, context: MerchantContext, generatedAt: Date) {
  if (format === "xml") {
    return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>GramerBazaar</title><link>${xmlEscape(context.baseUrl)}</link><description>GramerBazaar product feed</description>\n`;
  }
  if (format === "json") return `{"generatedAt":${JSON.stringify(generatedAt.toISOString())},"items":[`;
  return `${csvColumns.join(",")}\n`;
}

export function feedFooter(format: FeedFormat) {
  return format === "xml" ? "</channel></rss>\n" : format === "json" ? "]}" : "";
}

const tag = (name: string, value: string | undefined) => value === undefined || value === "" ? "" : `<g:${name}>${xmlEscape(value)}</g:${name}>`;

export function itemToXml(item: FeedItem) {
  return `<item>${tag("id", item.id)}${tag("item_group_id", item.item_group_id)}${tag("title", item.title)}${tag("description", item.description)}${tag("link", item.link)}${tag("image_link", item.image_link)}${item.additional_image_link.map((url) => tag("additional_image_link", url)).join("")}${tag("availability", item.availability)}${tag("price", item.price)}${tag("sale_price", item.sale_price)}${tag("condition", item.condition)}${tag("brand", item.brand)}${tag("gtin", item.gtin)}${tag("mpn", item.mpn)}${tag("identifier_exists", item.identifier_exists)}${tag("google_product_category", item.google_product_category)}${tag("product_type", item.product_type)}${tag("custom_label_0", item.vendor_name)}${tag("shipping_weight", item.shipping_weight)}${tag("size", item.size)}${tag("color", item.color)}${tag("gender", item.gender)}${tag("age_group", item.age_group)}${item.free_shipping_country ? `<g:shipping><g:country>${xmlEscape(item.free_shipping_country)}</g:country><g:price>0.00 ${xmlEscape(item.currency)}</g:price></g:shipping>` : ""}</item>\n`;
}

export const csvColumns = ["id", "item_group_id", "title", "description", "link", "image_link", "additional_image_link", "availability", "price", "sale_price", "condition", "brand", "gtin", "mpn", "sku", "identifier_exists", "google_product_category", "product_type", "vendor_name", "shipping_weight", "size", "color", "gender", "age_group", "country", "currency"] as const;

const csvCell = (value: string | undefined) => {
  const text = value ?? "";
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function itemToCsv(item: FeedItem) {
  const record: Partial<Record<(typeof csvColumns)[number], string | undefined>> = { ...item, additional_image_link: item.additional_image_link.join(",") };
  return `${csvColumns.map((column) => csvCell(record[column])).join(",")}\n`;
}

export function itemToJson(item: FeedItem) {
  return JSON.stringify(item);
}

export type MerchantSummary = {
  completedAt: string;
  total: number;
  exported: number;
  pending: number;
  rejected: number;
  missingData: number;
  warningCount: number;
  errorCount: number;
  byIssue: Record<string, { severity: IssueSeverity; count: number; message: string; recommendation: string }>;
  samples: Array<{ id: string; name: string; status: MerchantStatusKind; reasons: string[] }>;
};

export type MerchantRun = Omit<MerchantSummary, "completedAt"> & { startedAt: string; cursor: string | null; leaseUntil: string | null };

export type MerchantStatus = { lastRefreshAt: string | null; lastFetchAt: string | null; run: MerchantRun | null; summary: MerchantSummary | null };

export const emptyMerchantStatus: MerchantStatus = { lastRefreshAt: null, lastFetchAt: null, run: null, summary: null };

export function parseMerchantStatus(value: string | null | undefined): MerchantStatus {
  if (!value) return emptyMerchantStatus;
  try {
    const parsed = JSON.parse(value) as Partial<MerchantStatus>;
    return { ...emptyMerchantStatus, ...parsed };
  } catch {
    return emptyMerchantStatus;
  }
}

export function newMerchantRun(now: Date): MerchantRun {
  return { startedAt: now.toISOString(), cursor: null, leaseUntil: null, total: 0, exported: 0, pending: 0, rejected: 0, missingData: 0, warningCount: 0, errorCount: 0, byIssue: {}, samples: [] };
}

const maxSamples = 100;

export function addToRun(run: MerchantRun, row: MerchantProductRow, evaluation: MerchantEvaluation) {
  run.total++;
  if (evaluation.status === "EXPORTED") run.exported++;
  else if (evaluation.status === "PENDING") run.pending++;
  else run.rejected++;
  if (evaluation.issues.some((entry) => /^(MISSING|INVALID)_/.test(entry.code))) run.missingData++;
  for (const entry of evaluation.issues) {
    if (entry.severity === "error") run.errorCount++;
    else if (entry.severity === "warning") run.warningCount++;
    const bucket = run.byIssue[entry.code] ?? { severity: entry.severity, count: 0, message: entry.message, recommendation: entry.recommendation };
    bucket.count++;
    run.byIssue[entry.code] = bucket;
  }
  if (evaluation.status !== "EXPORTED" && run.samples.length < maxSamples) {
    run.samples.push({ id: row.id, name: row.name.slice(0, 120), status: evaluation.status, reasons: evaluation.issues.map((entry) => entry.message) });
  }
}

export type FeedHealth = "NOT_CHECKED" | "HEALTHY" | "NEEDS_ATTENTION" | "UNHEALTHY" | "DISABLED";

export function feedHealth(settings: MerchantSettings, summary: MerchantSummary | null): FeedHealth {
  if (!settings.feedEnabled) return "DISABLED";
  if (!summary) return "NOT_CHECKED";
  if (summary.exported === 0 && summary.total > 0) return "UNHEALTHY";
  if (summary.total > 0 && summary.rejected / summary.total >= 0.1) return "UNHEALTHY";
  return summary.rejected > 0 || summary.warningCount > 0 ? "NEEDS_ATTENTION" : "HEALTHY";
}
