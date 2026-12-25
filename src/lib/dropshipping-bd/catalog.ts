/**
 * Supplier catalog endpoints (documented fields only) → normalized, typed records.
 *   GET /api/reseller/product?page=&updated_since=   50 per page; current_page, last_page, total, products[]
 *   GET /api/reseller/product/availability?codes=   up to 100 product_codes; data[], not_found[]
 *   GET /api/reseller/cities                         data[] { city_id, name, delivery_charge, sub_cities[] }
 * The supplier gives no stock quantity: only in_stock / stock_status.
 */
import type { DsbdCall } from "@/lib/dropshipping-bd/client";

export type DsbdVariant = { variantId: number; attribute: string; value: string };
export type DsbdProduct = {
  productCode: number;
  supplierProductId: number | null;
  name: string;
  category: string | null;
  slug: string | null;
  thumbnail: string | null;
  images: string[];
  /** Our buying price (sale_price): what we pay the supplier. */
  cost: number;
  /** Supplier's suggested retail price (price). */
  suggestedPrice: number | null;
  details: string;
  available: boolean;
  inStock: boolean;
  videoUrl: string | null;
  variants: DsbdVariant[];
  supplierUpdatedAt: Date | null;
  imageVersion: string | null;
};

export type DsbdAvailability = {
  productCode: number;
  name: string | null;
  available: boolean;
  inStock: boolean;
  /** active | stock_out | unpublished */
  status: string | null;
  cost: number;
  regularPrice: number | null;
  suggestedPrice: number | null;
  supplierUpdatedAt: Date | null;
};

export type DsbdCity = { cityId: number; name: string; deliveryCharge: number; subCities: Array<{ subCityId: number; name: string }> };

const int = (value: unknown) => {
  const number = typeof value === "string" ? Number(value.replace(/[^\d.]/g, "")) : Number(value);
  return Number.isFinite(number) ? Math.round(number) : NaN;
};
const text = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
const bool = (value: unknown) => value === true || value === 1 || value === "1" || value === "true";
const date = (value: unknown) => {
  const raw = text(value);
  if (!raw) return null;
  // The supplier writes local Bangladesh time without a zone ("2026-11-14 20:53:20").
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw.replace(" ", "T")}+06:00`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};
const httpsUrl = (value: unknown) => {
  const raw = text(value);
  return /^https:\/\//i.test(raw) ? raw : null;
};

export function normalizeProduct(raw: unknown): DsbdProduct | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const productCode = int(row.product_code);
  if (!Number.isInteger(productCode) || productCode <= 0) return null;
  const thumbnail = httpsUrl(row.thumbnail_img);
  const gallery = Array.isArray(row.product_images) ? row.product_images.map((image) => httpsUrl((image as Record<string, unknown>)?.product_image)).filter((url): url is string => Boolean(url)) : [];
  const images = [...new Set([...(thumbnail ? [thumbnail] : []), ...gallery])];
  const variants = Array.isArray(row.product_variants) ? row.product_variants.flatMap((entry) => {
    const variant = entry as Record<string, unknown>;
    const variantId = int(variant.variant_id);
    const attribute = text(variant.attribute);
    const value = text(variant.variant);
    return Number.isInteger(variantId) && variantId > 0 && value ? [{ variantId, attribute: attribute || "Option", value }] : [];
  }) : [];
  const cost = int(row.sale_price);
  const suggested = int(row.price);
  const supplierProductId = int(row.id);
  return {
    productCode,
    supplierProductId: Number.isInteger(supplierProductId) && supplierProductId > 0 ? supplierProductId : null,
    name: text(row.name).slice(0, 300) || `Product ${productCode}`,
    category: text(row.category).slice(0, 120) || null,
    slug: text(row.slug).slice(0, 200) || null,
    thumbnail,
    images,
    cost: Number.isFinite(cost) && cost > 0 ? cost : 0,
    suggestedPrice: Number.isFinite(suggested) && suggested > 0 ? suggested : null,
    details: text(row.details).slice(0, 20_000),
    available: bool(row.available),
    inStock: row.in_stock === undefined ? text(row.stock_status) === "in_stock" : bool(row.in_stock),
    videoUrl: httpsUrl(row.video_url),
    variants,
    supplierUpdatedAt: date(row.updated_at),
    imageVersion: text(row.image_version) || null
  };
}

export function normalizeAvailability(raw: unknown): DsbdAvailability | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const productCode = int(row.product_code);
  if (!Number.isInteger(productCode) || productCode <= 0) return null;
  const cost = int(row.your_price);
  const regular = int(row.regular_price);
  const suggested = int(row.suggested_price);
  return {
    productCode,
    name: text(row.name) || null,
    available: bool(row.available),
    inStock: row.in_stock === undefined ? text(row.stock_status) === "in_stock" : bool(row.in_stock),
    status: text(row.status) || null,
    cost: Number.isFinite(cost) && cost > 0 ? cost : 0,
    regularPrice: Number.isFinite(regular) && regular > 0 ? regular : null,
    suggestedPrice: Number.isFinite(suggested) && suggested > 0 ? suggested : null,
    supplierUpdatedAt: date(row.updated_at)
  };
}

export function normalizeCities(raw: unknown): DsbdCity[] {
  // Documented as a list of cities; accept it bare or wrapped in { data: [...] }.
  const data = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).data) ? (raw as { data: unknown[] }).data : [];
  return data.flatMap((entry) => {
    const city = entry as Record<string, unknown>;
    const cityId = int(city.city_id);
    if (!Number.isInteger(cityId) || cityId <= 0) return [];
    const charge = int(city.delivery_charge);
    const subCities = Array.isArray(city.sub_cities) ? city.sub_cities.flatMap((item) => {
      const sub = item as Record<string, unknown>;
      const subCityId = int(sub.sub_city_id);
      return Number.isInteger(subCityId) && subCityId > 0 ? [{ subCityId, name: text(sub.name) }] : [];
    }) : [];
    return [{ cityId, name: text(city.name), deliveryCharge: Number.isFinite(charge) && charge >= 0 ? charge : 0, subCities }];
  });
}

export async function fetchProductPage(call: DsbdCall, input: { page: number; updatedSince?: Date | null }) {
  const body = await call("/api/reseller/product", { query: { page: Math.max(1, Math.floor(input.page)), updated_since: input.updatedSince ? input.updatedSince.toISOString() : undefined } });
  const products = Array.isArray(body.products) ? body.products.map(normalizeProduct).filter((item): item is DsbdProduct => Boolean(item)) : [];
  const currentPage = int(body.current_page);
  const lastPage = int(body.last_page);
  const total = int(body.total);
  return { products, currentPage: Number.isFinite(currentPage) ? currentPage : input.page, lastPage: Number.isFinite(lastPage) && lastPage > 0 ? lastPage : 1, total: Number.isFinite(total) ? total : products.length };
}

/** Availability for up to 100 codes per call (more codes → more calls). */
export async function fetchAvailability(call: DsbdCall, codes: number[]) {
  const unique = [...new Set(codes.filter((code) => Number.isInteger(code) && code > 0))];
  const items: DsbdAvailability[] = [];
  const notFound: number[] = [];
  for (let index = 0; index < unique.length; index += 100) {
    const body = await call("/api/reseller/product/availability", { query: { codes: unique.slice(index, index + 100).join(",") } });
    if (Array.isArray(body.data)) items.push(...body.data.map(normalizeAvailability).filter((item): item is DsbdAvailability => Boolean(item)));
    if (Array.isArray(body.not_found)) notFound.push(...body.not_found.map(int).filter((code) => Number.isInteger(code)));
  }
  return { items, notFound };
}

export async function fetchCities(call: DsbdCall) {
  return normalizeCities(await call("/api/reseller/cities"));
}
