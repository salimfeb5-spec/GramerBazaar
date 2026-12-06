/**
 * DropBazar catalog: tolerant normalisers for the Partner API's product payloads (pure; unit-tested).
 * Documented fields: id, title, thumbnail, price (cost), suggested_price, stock (boolean), categories[],
 * variants[] (id, unit, attribute, price, stock). Detail adds a gallery and description; their exact
 * names are not documented, so several common spellings are accepted.
 */
import type { DropbazarCall } from "@/lib/dropbazar/client";

export type DropbazarVariant = { id: number; unit: string; attribute: string; price: number; stock: number };
export type DropbazarProduct = {
  id: number;
  title: string;
  description: string;
  cost: number;
  suggestedPrice: number | null;
  inStock: boolean;
  stock: number;
  images: string[];
  categories: Array<{ id: number; name: string }>;
  variants: DropbazarVariant[];
};
export type DropbazarCategory = { id: number; name: string; productCount: number | null; children: DropbazarCategory[] };
export type DropbazarPage<T> = { items: T[]; page: number; lastPage: number | null; total: number | null };

const num = (value: unknown) => {
  const n = typeof value === "string" ? Number(value.replace(/[,৳\s]/g, "")) : typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(n) ? n : null;
};
const str = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});

/** Stock: boolean (in stock / out) or a number. Unknown counts become 100 when in stock. */
export function stockCount(value: unknown) {
  if (typeof value === "boolean") return value ? 100 : 0;
  const n = num(value);
  if (n !== null) return Math.max(0, Math.min(Math.floor(n), 100_000));
  if (typeof value === "string") return /^(in[_\s-]?stock|yes|true|available)$/i.test(value.trim()) ? 100 : 0;
  return 0;
}

function imageUrl(value: unknown): string | null {
  const raw = typeof value === "string" ? value : str(record(value).url || record(value).image || record(value).src || record(value).path || record(value).original);
  return /^https:\/\//i.test(raw) ? raw : null;
}

export function normaliseProduct(raw: unknown): DropbazarProduct | null {
  const row = record(raw);
  const id = num(row.id);
  const title = str(row.title || row.name);
  if (!id || !title) return null;
  const gallery = [row.gallery, row.images, row.photos, row.media].find(Array.isArray) as unknown[] | undefined;
  const images = [...new Set([imageUrl(row.thumbnail), ...(gallery ?? []).map(imageUrl)].filter((url): url is string => Boolean(url)))];
  const variants = (Array.isArray(row.variants) ? row.variants : []).map((value) => {
    const variant = record(value);
    const variantId = num(variant.id);
    const attribute = str(variant.attribute || variant.value || variant.name);
    if (!variantId || !attribute) return null;
    return { id: variantId, unit: str(variant.unit) || "Option", attribute, price: num(variant.price) ?? num(row.price) ?? 0, stock: stockCount(variant.stock ?? row.stock) };
  }).filter((variant): variant is DropbazarVariant => variant !== null);
  const cost = num(row.price) ?? 0;
  const suggested = num(row.suggested_price);
  const stock = variants.length ? variants.reduce((sum, variant) => sum + variant.stock, 0) : stockCount(row.stock);
  return {
    id,
    title,
    description: str(row.description || row.details || row.short_description),
    cost: Math.round(cost),
    suggestedPrice: suggested !== null && suggested > 0 ? Math.round(suggested) : null,
    inStock: stock > 0,
    stock,
    images,
    categories: (Array.isArray(row.categories) ? row.categories : []).map((value) => ({ id: num(record(value).id) ?? 0, name: str(record(value).name) })).filter((category) => category.id > 0),
    variants
  };
}

export function normaliseCategories(raw: unknown): DropbazarCategory[] {
  const list = Array.isArray(raw) ? raw : Array.isArray(record(raw).categories) ? record(raw).categories as unknown[] : [];
  return list.map((value) => {
    const row = record(value);
    return { id: num(row.id) ?? 0, name: str(row.name || row.title), productCount: num(row.products_count ?? row.product_count ?? row.count), children: normaliseCategories(row.children ?? row.child ?? row.subcategories ?? []) };
  }).filter((category) => category.id > 0 && category.name);
}

/** Paginated lists: Laravel-style ({ data, current_page, last_page, total }) or { items, meta } or a plain array. */
export function normalisePage<T>(raw: unknown, map: (value: unknown) => T | null): DropbazarPage<T> {
  const row = record(raw);
  const list = Array.isArray(raw) ? raw : Array.isArray(row.data) ? row.data : Array.isArray(row.items) ? row.items : Array.isArray(row.products) ? row.products : [];
  const meta = record(row.meta ?? row.pagination ?? row);
  return {
    items: (list as unknown[]).map(map).filter((item): item is T => item !== null),
    page: num(meta.current_page ?? meta.page) ?? 1,
    lastPage: num(meta.last_page ?? meta.total_pages ?? meta.pages),
    total: num(meta.total)
  };
}

export async function listDropbazarCategories(call: DropbazarCall) {
  return normaliseCategories(await call("/categories"));
}

export async function listDropbazarProducts(call: DropbazarCall, query: { categoryId?: number; search?: string; updatedSince?: string; page?: number; perPage?: number }) {
  const raw = await call("/products", { query: { category_id: query.categoryId, search: query.search, updated_since: query.updatedSince, page: query.page ?? 1, per_page: Math.min(query.perPage ?? 50, 100) } });
  return normalisePage(raw, normaliseProduct);
}

export async function getDropbazarProduct(call: DropbazarCall, id: number) {
  const product = normaliseProduct(await call(`/products/${id}`));
  if (!product) throw new Error(`DropBazar product ${id} returned no usable data.`);
  return product;
}
