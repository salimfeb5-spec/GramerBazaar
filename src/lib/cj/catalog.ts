/**
 * CJ catalog reads (admin-only data): search, categories, product detail, inventory, US freight.
 * Field names follow developers.cjdropshipping.com (API v2, 2026-11):
 *   GET  /product/listV2               keyWord, page, size, categoryId, countryCode, startWarehouseInventory
 *   GET  /product/getCategory
 *   GET  /product/query?pid=           productNameEn, description, bigImage, productImageSet, productWeight, packingWeight, variants[]
 *   GET  /product/stock/getInventoryByPid?pid=   inventories[], variantInventories[{ vid, inventory[{ countryCode, totalInventory }] }]
 *   POST /logistic/freightCalculate    { startCountryCode, endCountryCode, products[{ vid, quantity }] } → [{ logisticName, logisticPrice, logisticAging }]
 *   POST /product/queryVideosByProductId { productId } → [{ videoUrl, videoState, coverURL, … }]
 *        (downloading videoUrl needs Referer: https://developers.cjdropshipping.com/)
 * Units from CJ: weights in grams, dimensions in millimetres, prices in USD.
 */
import type { CjRequestOptions } from "@/lib/cj/client";

export type CjCall = <T>(path: string, options?: Omit<CjRequestOptions, "accessToken">) => Promise<T>;

const num = (value: unknown) => {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
};
const str = (value: unknown) => (typeof value === "string" ? value : value === null || value === undefined ? "" : String(value)).trim();

// ---- Search -----------------------------------------------------------------------------------

export type CjSearchItem = {
  pid: string;
  name: string;
  sku: string;
  image: string | null;
  sellPrice: number | null;
  inventory: number | null;
  categoryName: string | null;
  verifiedWarehouse: boolean;
  /** CJ lists at least one product video (isVideo = 1). */
  hasVideo: boolean;
};

export type CjSearchParams = { keyword?: string; categoryId?: string; page?: number; size?: number; countryCode?: string | null; minStock?: number | null; videoOnly?: boolean };

type RawListV2 = {
  totalRecords?: number;
  totalPages?: number;
  pageNumber?: number;
  content?: Array<{ productList?: Array<Record<string, unknown>> }>;
};

export async function searchCjProducts(call: CjCall, params: CjSearchParams) {
  const size = Math.min(Math.max(params.size ?? 20, 1), 50);
  const page = Math.min(Math.max(params.page ?? 1, 1), 1000);
  const data = await call<RawListV2>("/product/listV2", {
    method: "GET",
    query: {
      keyWord: params.keyword?.trim() || undefined,
      categoryId: params.categoryId || undefined,
      countryCode: params.countryCode || undefined,
      startWarehouseInventory: params.minStock && params.minStock > 0 ? params.minStock : undefined,
      // productType 10 = products with a video.
      productType: params.videoOnly ? 10 : undefined,
      page,
      size
    }
  });
  const items: CjSearchItem[] = (data?.content ?? []).flatMap((block) => block.productList ?? []).map((row) => ({
    pid: str(row.id),
    name: str(row.nameEn),
    sku: str(row.sku),
    image: str(row.bigImage) || null,
    sellPrice: num(row.nowPrice) ?? num(row.sellPrice),
    inventory: num(row.warehouseInventoryNum),
    categoryName: str(row.threeCategoryName) || null,
    verifiedWarehouse: num(row.verifiedWarehouse) === 1,
    hasVideo: num(row.isVideo) === 1
  })).filter((item) => item.pid)
    // Prefer products with a video (stable: CJ's order otherwise).
    .map((item, index) => ({ item, index })).sort((a, b) => Number(b.item.hasVideo) - Number(a.item.hasVideo) || a.index - b.index).map(({ item }) => item);
  return { page, size, total: data?.totalRecords ?? items.length, totalPages: data?.totalPages ?? 1, items };
}

// ---- Categories -------------------------------------------------------------------------------

type RawCategoryTree = Array<{ categoryFirstName?: string; categoryFirstList?: Array<{ categorySecondName?: string; categorySecondList?: Array<{ categoryId?: string; categoryName?: string }> }> }>;

export async function getCjCategories(call: CjCall) {
  const tree = await call<RawCategoryTree>("/product/getCategory", { method: "GET" });
  return (tree ?? []).flatMap((first) => (first.categoryFirstList ?? []).flatMap((second) => (second.categorySecondList ?? []).map((third) => ({
    id: str(third.categoryId),
    name: str(third.categoryName),
    path: [str(first.categoryFirstName), str(second.categorySecondName), str(third.categoryName)].filter(Boolean).join(" / ")
  })))).filter((category) => category.id && category.name);
}

// ---- Detail -----------------------------------------------------------------------------------

export type CjVariantDetail = {
  vid: string;
  sku: string;
  key: string;
  name: string;
  image: string | null;
  price: number;
  weightGrams: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
};

export type CjProductDetail = {
  pid: string;
  name: string;
  sku: string;
  description: string;
  images: string[];
  productWeightGrams: number | null;
  packingWeightGrams: number | null;
  categoryId: string | null;
  categoryName: string | null;
  /** e.g. "Color-Size" when CJ provides it; used to name variant options. */
  variantKeyNames: string[];
  variants: CjVariantDetail[];
};

export async function getCjProductDetail(call: CjCall, pid: string): Promise<CjProductDetail> {
  const raw = await call<Record<string, unknown>>("/product/query", { method: "GET", query: { pid } });
  const imageSet = Array.isArray(raw?.productImageSet) ? raw.productImageSet.map(str) : typeof raw?.productImage === "string" ? [str(raw.productImage)] : [];
  const images = [...new Set([str(raw?.bigImage), ...imageSet].filter(Boolean))];
  const keyNames = str(raw?.productKeyEn).split(/[-/]/).map((name) => name.trim()).filter(Boolean);
  const variants = (Array.isArray(raw?.variants) ? raw.variants as Array<Record<string, unknown>> : []).map((variant) => ({
    vid: str(variant.vid),
    sku: str(variant.variantSku),
    key: str(variant.variantKey),
    name: str(variant.variantNameEn),
    image: str(variant.variantImage) || null,
    price: num(variant.variantSellPrice) ?? num(raw?.sellPrice) ?? 0,
    weightGrams: num(variant.variantWeight),
    lengthMm: num(variant.variantLength),
    widthMm: num(variant.variantWidth),
    heightMm: num(variant.variantHeight)
  })).filter((variant) => variant.vid);
  return {
    pid: str(raw?.pid) || pid,
    name: str(raw?.productNameEn),
    sku: str(raw?.productSku),
    description: typeof raw?.description === "string" ? raw.description : "",
    images,
    productWeightGrams: num(raw?.productWeight),
    packingWeightGrams: num(raw?.packingWeight),
    categoryId: str(raw?.categoryId) || null,
    categoryName: str(raw?.categoryName) || null,
    variantKeyNames: keyNames,
    variants
  };
}

// ---- Inventory --------------------------------------------------------------------------------

export type CjInventory = {
  warehouses: Array<{ countryCode: string; name: string; total: number }>;
  /** vid → { countryCode → quantity } */
  byVariant: Map<string, Record<string, number>>;
};

export async function getCjInventory(call: CjCall, pid: string): Promise<CjInventory> {
  const raw = await call<{ inventories?: Array<Record<string, unknown>>; variantInventories?: Array<{ vid?: string; inventory?: Array<Record<string, unknown>> }> }>("/product/stock/getInventoryByPid", { method: "GET", query: { pid } });
  const warehouses = (raw?.inventories ?? []).map((row) => ({
    countryCode: str(row.countryCode).toUpperCase(),
    name: str(row.areaEn) || str(row.countryNameEn),
    total: Math.max(0, num(row.totalInventoryNum) ?? 0)
  }));
  const byVariant = new Map<string, Record<string, number>>();
  for (const variant of raw?.variantInventories ?? []) {
    const vid = str(variant.vid);
    if (!vid) continue;
    const counts: Record<string, number> = {};
    for (const row of variant.inventory ?? []) {
      const country = str(row.countryCode).toUpperCase();
      if (country) counts[country] = (counts[country] ?? 0) + Math.max(0, num(row.totalInventory) ?? 0);
    }
    byVariant.set(vid, counts);
  }
  return { warehouses, byVariant };
}

// ---- Freight ----------------------------------------------------------------------------------

export type CjFreightOption = { logisticName: string; price: number; daysMin: number | null; daysMax: number | null };

export function parseAging(aging: unknown): { daysMin: number | null; daysMax: number | null } {
  const numbers = str(aging).match(/\d+/g)?.map(Number) ?? [];
  if (!numbers.length) return { daysMin: null, daysMax: null };
  return { daysMin: Math.min(...numbers), daysMax: Math.max(...numbers) };
}

/** Fastest option (lowest max days); ties → cheapest. Options without a time go last. */
export function pickFreightOption(options: CjFreightOption[]) {
  return [...options].sort((a, b) => (a.daysMax ?? 999) - (b.daysMax ?? 999) || a.price - b.price)[0] ?? null;
}

export async function estimateCjFreight(call: CjCall, vid: string, fromCountry = "US", toCountry = "US") {
  const rows = await call<Array<Record<string, unknown>>>("/logistic/freightCalculate", {
    method: "POST",
    body: { startCountryCode: fromCountry, endCountryCode: toCountry, products: [{ quantity: 1, vid }] }
  });
  const options: CjFreightOption[] = (rows ?? []).map((row) => ({ logisticName: str(row.logisticName), price: num(row.logisticPrice) ?? Number.NaN, ...parseAging(row.logisticAging) }))
    .filter((option) => option.logisticName && Number.isFinite(option.price) && option.price >= 0);
  return { options, chosen: pickFreightOption(options) };
}

/** Freight for a whole CJ order (several variants and quantities) to the customer's country. */
export async function estimateCjOrderFreight(call: CjCall, products: Array<{ vid: string; quantity: number }>, fromCountry = "US", toCountry = "US") {
  const rows = await call<Array<Record<string, unknown>>>("/logistic/freightCalculate", {
    method: "POST",
    body: { startCountryCode: fromCountry, endCountryCode: toCountry, products: products.map((product) => ({ quantity: product.quantity, vid: product.vid })) }
  });
  const options: CjFreightOption[] = (rows ?? []).map((row) => ({ logisticName: str(row.logisticName), price: num(row.logisticPrice) ?? Number.NaN, ...parseAging(row.logisticAging) }))
    .filter((option) => option.logisticName && Number.isFinite(option.price) && option.price >= 0);
  return { options, chosen: pickFreightOption(options) };
}

// ---- Videos -----------------------------------------------------------------------------------

export type CjVideo = { url: string; coverUrl: string | null; durationSeconds: number | null };

/** Listed product videos in CJ's order. The first one is used as the product's video. */
export async function getCjProductVideos(call: CjCall, pid: string): Promise<CjVideo[]> {
  const rows = await call<Array<Record<string, unknown>>>("/product/queryVideosByProductId", { method: "POST", body: { productId: pid } });
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => !str(row.videoState) || str(row.videoState) === "ON_STATE")
    .map((row) => ({ url: str(row.videoUrl), coverUrl: str(row.coverURL) || null, durationSeconds: num(row.duration) }))
    .filter((video) => /^https:\/\//i.test(video.url));
}
