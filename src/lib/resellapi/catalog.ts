/**
 * ResellAPI responses → typed records, per the dashboard docs (v2.0.3) and the key's Field Permissions list:
 *   list    id, name, source (engine), slug, sku, brand, product_url, regular_price, suggested_price*, selling_price,
 *           dropshipper_price*, profit*, stock_status, stock_qty, image_url, images, remote_images, category,
 *           categories, extra_data, badges, discount, uploaded_at, pricing*, cps*, first_seen_at, updated_at
 *   detail  + description_html, short_description, category_object(s), category_ids, price_history
 *   (* = off by default; dropshipper_price is needed for the supplier cost)
 * Each key can switch fields off. Nothing is invented: a field that is not in the response stays null, and
 * fieldReport() tells the admin what is missing. Our cost is dropshipper_price only — never selling_price or
 * regular_price (those are the source's retail prices).
 */
import type { RaCall } from "@/lib/resellapi/client";

export type RaVariant = { key: string; label: string; attributes: Record<string, string>; cost: number | null; suggestedPrice: number | null; inStock: boolean | null; stock: number | null };
export type RaProduct = {
  slug: string;
  supplierId: string | null;
  name: string;
  category: string | null;
  categorySlug: string | null;
  source: string | null;
  sourceSlug: string | null;
  sourceProductId: string | null;
  /** Our buying price (dropshipper price), whole Taka. */
  cost: number | null;
  suggestedPrice: number | null;
  inStock: boolean | null;
  stock: number | null;
  status: string | null;
  images: string[];
  description: string | null;
  variants: RaVariant[];
  supplierUpdatedAt: Date | null;
};
export type RaChange = { slug: string; type: string | null; cost: number | null; suggestedPrice: number | null; inStock: boolean | null; stock: number | null; status: string | null; changedAt: Date | null };
export type RaCategory = { name: string; slug: string | null; count: number | null; source: string | null };
export type RaSource = { name: string; slug: string; productCount: number | null; active: boolean | null; lastRunStatus: string | null };

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj | null => (value && typeof value === "object" && !Array.isArray(value) ? value as Obj : null);
const first = (row: Obj, keys: string[]) => { for (const key of keys) if (row[key] !== undefined && row[key] !== null && row[key] !== "") return row[key]; return undefined; };
const text = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
const money = (value: unknown) => {
  const number = typeof value === "string" ? Number(value.replace(/[^\d.]/g, "")) : Number(value);
  return value === undefined || value === null || value === "" || !Number.isFinite(number) || number < 0 ? null : Math.round(number);
};
const int = (value: unknown) => { const number = Number(value); return value === undefined || value === null || value === "" || !Number.isFinite(number) ? null : Math.max(0, Math.floor(number)); };
const date = (value: unknown) => { const raw = text(value); if (!raw) return null; const parsed = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(raw) || /^\d+$/.test(raw) ? (/^\d+$/.test(raw) ? Number(raw) * (raw.length <= 10 ? 1000 : 1) : raw) : `${raw.replace(" ", "T")}+06:00`); return Number.isNaN(parsed.getTime()) ? null : parsed; };
const https = (value: unknown) => { const raw = text(value); return /^https:\/\//i.test(raw) ? raw : /^\/\//.test(raw) ? `https:${raw}` : null; };
const named = (value: unknown) => { const o = obj(value); return o ? { name: text(first(o, ["title", "name", "display_name", "label"])) || null, slug: text(first(o, ["slug", "source_name", "id", "code"])) || null } : { name: text(value) || null, slug: null }; };

/** ResellAPI source engines (the `source` filter values) and their display names. */
export const RA_ENGINES: Record<string, string> = { dropshop: "DropShop BD", easydrop: "EasyDrop Asia", dropshippingbd: "Dropshipping BD", resellkori: "ResellKori" };
const engineSlug = (value: string | null) => value ? value.toLowerCase().replace(/[^a-z0-9]+/g, "") : null;

function stockOf(row: Obj) {
  const status = text(first(row, ["stock_status", "stockStatus", "availability"])).toLowerCase();
  const quantity = int(first(row, ["stock_qty", "stock_quantity", "stock", "quantity", "available_stock", "qty"]));
  const flag = first(row, ["in_stock", "inStock", "is_in_stock", "available"]);
  const inStock = status ? /^(in_?stock|available|instock|yes|true)$/.test(status) || (!/out|unavailable|no|false/.test(status) && quantity !== 0)
    : typeof flag === "boolean" ? flag : flag === 1 || flag === "1" ? true : flag === 0 || flag === "0" ? false : quantity !== null ? quantity > 0 : null;
  return { inStock, stock: quantity };
}

function imagesOf(row: Obj) {
  const list: unknown[] = [];
  for (const key of ["images", "remote_images", "gallery", "image_urls", "photos"]) if (Array.isArray(row[key])) list.push(...(row[key] as unknown[]));
  for (const key of ["image_url", "image", "thumbnail", "thumbnail_url", "main_image", "featured_image"]) if (row[key]) list.unshift(row[key]);
  const urls = list.map((entry) => https(typeof entry === "string" ? entry : first(obj(entry) ?? {}, ["url", "src", "image", "original", "large"]))).filter((url): url is string => Boolean(url));
  return [...new Set(urls)];
}

function variantsOf(row: Obj): RaVariant[] {
  const list = first(row, ["variants", "variations", "options"]);
  if (!Array.isArray(list)) return [];
  return list.slice(0, 100).flatMap((entry, index) => {
    const v = obj(entry);
    if (!v) return [];
    const attributes: Record<string, string> = {};
    const attrs = first(v, ["attributes", "attribute", "options"]);
    if (Array.isArray(attrs)) for (const a of attrs) { const o = obj(a); if (o) { const k = text(first(o, ["name", "key", "attribute"])); const val = text(first(o, ["value", "option", "variant"])); if (k && val) attributes[k] = val; } }
    else if (obj(attrs)) for (const [k, val] of Object.entries(obj(attrs)!)) if (text(val)) attributes[k] = text(val);
    for (const k of ["size", "color", "colour"]) if (text(v[k]) && !attributes[k]) attributes[k[0].toUpperCase() + k.slice(1)] = text(v[k]);
    const label = text(first(v, ["name", "title", "label", "value"])) || Object.values(attributes).join(" / ");
    if (!label) return [];
    const { inStock, stock } = stockOf(v);
    return [{ key: text(first(v, ["id", "sku", "slug", "variant_id"])) || `v${index + 1}`, label: label.slice(0, 120), attributes, cost: money(first(v, ["dropshipper_price", "reseller_price", "cost", "price"])), suggestedPrice: money(first(v, ["suggested_price", "retail_price", "regular_price"])), inStock, stock }];
  });
}

export function normalizeProduct(raw: unknown): RaProduct | null {
  const row = obj(raw);
  if (!row) return null;
  const slug = text(first(row, ["slug", "product_slug"]));
  if (!slug || slug.length > 300) return null;
  const category = named(first(row, ["category_object", "category", "category_name"]) ?? (Array.isArray(row.categories) ? (row.categories as unknown[])[0] : undefined));
  const source = named(first(row, ["source", "source_name", "engine"]));
  const engine = engineSlug(text(first(row, ["source_slug"])) || source.slug || source.name);
  const { inStock, stock } = stockOf(row);
  return {
    slug,
    supplierId: text(first(row, ["id", "_id", "product_id"])) || null,
    name: text(first(row, ["name", "title", "product_name"])).slice(0, 300) || slug,
    category: category.name, categorySlug: text(first(row, ["category_slug"])) || category.slug,
    source: engine ? RA_ENGINES[engine] ?? source.name : source.name, sourceSlug: engine,
    sourceProductId: text(first(row, ["source_product_id", "sku", "external_id"])) || null,
    // Supplier cost: dropshipper_price (or the reseller price inside `pricing`, when that field is enabled).
    cost: money(first(row, ["dropshipper_price"]) ?? first(obj(row.pricing) ?? {}, ["reseller_price", "reseller"])),
    suggestedPrice: money(first(row, ["suggested_price"])),
    inStock, stock,
    status: text(first(row, ["status", "product_status"])) || null,
    images: imagesOf(row),
    description: text(first(row, ["description_html", "description", "short_description"])).slice(0, 20_000) || null,
    variants: variantsOf(row),
    supplierUpdatedAt: date(first(row, ["updated_at", "uploaded_at", "first_seen_at"]))
  };
}

export function normalizeChange(raw: unknown): RaChange | null {
  const row = obj(raw);
  if (!row) return null;
  const slug = text(first(row, ["slug", "product_slug"]));
  if (!slug) return null;
  // The change feed is a trigger only: price changes don't say which price (cost or retail) moved, so the sync
  // re-reads the product detail instead of guessing. Only the stock status is taken from it.
  const details = obj(row.details) ?? {};
  const type = text(row.change_type).toLowerCase();
  const status = text(details.new_status).toLowerCase();
  const inStock = /stock/.test(type) && status ? /^(in_?stock|instock|available)$/.test(status) : null;
  return { slug, type: type || null, cost: null, suggestedPrice: null, inStock, stock: null, status: null, changedAt: date(first(row, ["detected_at", "changed_at", "updated_at"])) };
}

const listOf = (body: Obj, keys = ["data", "products", "items", "results"]) => {
  for (const key of keys) { const value = body[key]; if (Array.isArray(value)) return value; const nested = obj(value); if (nested) for (const inner of ["items", "products", "data", "results"]) if (Array.isArray(nested[inner])) return nested[inner] as unknown[]; }
  return [];
};

export function pageMeta(body: Obj, requestedPage: number, count: number, limit: number) {
  const meta = obj(body.meta) ?? obj(body.pagination) ?? obj(obj(body.data)?.meta) ?? {};
  const total = int(first(meta, ["total", "total_count", "count"]));
  const page = int(first(meta, ["page", "current_page"])) ?? requestedPage;
  const perPage = int(first(meta, ["limit", "per_page", "page_size"])) ?? limit;
  const lastPage = int(first(meta, ["last_page", "total_pages", "pages"])) ?? (total !== null && perPage ? Math.max(1, Math.ceil(total / perPage)) : null);
  return { total, page, perPage, lastPage, hasMore: lastPage !== null ? page < lastPage : count >= limit };
}

/** Which product fields this key's responses actually contain (dashboard → Field Permissions). */
/** Fields needed to import (cost, stock, picture), and fields that only improve filters and details. */
export const RA_REQUIRED_FIELDS = { slug: ["slug"], name: ["name"], dropshipper_price: ["dropshipper_price", "pricing"], stock_status: ["stock_status", "stock_qty"], images: ["images", "image_url", "remote_images"] } as const;
export const RA_USEFUL_FIELDS = { suggested_price: ["suggested_price"], category: ["category", "categories"], source: ["source"], updated_at: ["updated_at"] } as const;
export const RA_DETAIL_USEFUL_FIELDS = { description_html: ["description_html", "short_description"] } as const;
export function fieldReport(rows: unknown[]) {
  const keys = new Set<string>();
  for (const row of rows.slice(0, 20)) { const o = obj(row); if (o) for (const [key, value] of Object.entries(o)) if (value !== null && value !== undefined) keys.add(key); }
  const check = (groups: Record<string, readonly string[]>) => Object.entries(groups).map(([name, aliases]) => ({ field: name, present: aliases.some((alias) => keys.has(alias)) }));
  return { keys: [...keys].sort(), required: check(RA_REQUIRED_FIELDS), useful: check(RA_USEFUL_FIELDS), detail: check(RA_DETAIL_USEFUL_FIELDS) };
}

/** The API caps limit at 100. */
export const RA_PAGE_SIZE = 100;

export async function fetchProductPage(call: RaCall, input: { page: number; search?: string; category?: string; source?: string; limit?: number }) {
  const limit = input.limit ?? RA_PAGE_SIZE;
  const body = await call("/products", { query: { page: Math.max(1, Math.floor(input.page)), limit, search: input.search?.trim() || undefined, category: input.category || undefined, source: input.source || undefined } });
  const rows = listOf(body);
  const products = rows.map(normalizeProduct).filter((item): item is RaProduct => Boolean(item));
  // An API key lists only the products selected in ResellAPI → My Products; an empty selection returns a message.
  return { products, rawRows: rows, message: typeof body.message === "string" ? body.message.slice(0, 300) : null, ...pageMeta(body, input.page, rows.length, limit) };
}

export async function fetchProductDetail(call: RaCall, slug: string) {
  const body = await call(`/products/${encodeURIComponent(slug)}`);
  const raw = obj(body.data) ?? obj(body.product) ?? body;
  return { product: normalizeProduct(raw), raw };
}

/** Latest price & stock changes, newest first, global (not only My Products). The API takes limit (max 200) only. */
export async function fetchChanges(call: RaCall, input: { limit?: number } = {}) {
  const body = await call("/products/changes", { query: { limit: Math.min(200, input.limit ?? 200) } });
  const rows = listOf(body, ["data", "changes", "items"]);
  return { changes: rows.map(normalizeChange).filter((item): item is RaChange => Boolean(item)), rawRows: rows };
}

export async function fetchCategories(call: RaCall): Promise<RaCategory[]> {
  const rows = listOf(await call("/categories"), ["data", "categories", "items"]);
  return rows.flatMap((raw) => { const row = obj(raw); if (!row) return []; const name = text(first(row, ["name", "title"])); if (!name) return []; return [{ name: name.slice(0, 120), slug: text(first(row, ["slug", "id"])) || null, count: int(first(row, ["count", "product_count", "products_count", "total"])), source: named(first(row, ["source", "source_name"])).name }]; });
}

export async function fetchSources(call: RaCall): Promise<RaSource[]> {
  const rows = listOf(await call("/sources"), ["data", "sources", "items"]);
  return rows.flatMap((raw) => {
    const row = obj(raw); if (!row) return [];
    const slug = engineSlug(text(first(row, ["source_name", "slug", "name"])));
    if (!slug) return [];
    const name = text(first(row, ["display_name"])) || RA_ENGINES[slug] || slug;
    const active = first(row, ["is_active", "active"]);
    // product_count here is how many products YOU selected from this source, not the source's size.
    return [{ name: name.slice(0, 80), slug: slug.slice(0, 80), productCount: int(first(row, ["product_count"])), active: typeof active === "boolean" ? active : null, lastRunStatus: text(row.last_run_status) || null }];
  });
}
