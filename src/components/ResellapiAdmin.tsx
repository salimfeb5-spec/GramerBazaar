"use client";
/* eslint-disable @next/next/no-img-element -- admin-only preview of remote supplier images */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, CloudDownload, Download, ExternalLink, Eye, Loader2, Lock, PlugZap, RefreshCw, Search, Unlock, X } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { Alert } from "@/components/AdminAlert";

const API = "/api/admin/resellapi";

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(payload?.error ?? `Request failed (${response.status}).`);
  return payload as T;
}

const taka = (value: number | null | undefined) => value === null || value === undefined ? "—" : `৳${value.toLocaleString("en-US")}`;
const errorText = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
type Tone = "ok" | "bad" | "warn" | "info";
type Message = { tone: Tone; text: ReactNode } | null;
const Spinner = () => <Loader2 size={16} className="dsb-spin" aria-hidden />;

export { Alert };

type FieldCheck = { field: string; present: boolean };
type Report = { keys: string[]; required: FieldCheck[]; useful: FieldCheck[]; detail?: FieldCheck[] };
export type RaFieldReport = { list: Report; detail: Report; checkedAt: string } | null;

/** Which response fields this API key returns (dashboard → Field Permissions). */
export function RaFieldReportView({ report }: { report: RaFieldReport }) {
  const { t } = useI18n();
  if (!report) return <p className="dsb-empty" style={{ textAlign: "left", padding: 0 }}>{t("Run “Test connection” to check which response fields your API key returns.")}</p>;
  const missing = [...new Set([...report.list.required, ...report.detail.required].filter((entry) => !entry.present).map((entry) => entry.field))];
  const usefulMissing = [...report.list.useful, ...(report.detail.keys.length ? report.detail.detail ?? [] : [])].filter((entry) => !entry.present).map((entry) => entry.field);
  const row = (label: string, checks: FieldCheck[]) => <li><span>{label}</span><span style={{ display: "flex", flexWrap: "wrap", gap: 4, justifyContent: "flex-end" }}>{checks.map((entry) => <span key={entry.field} className={`dsb-badge ${entry.present ? "ok" : "bad"}`}>{entry.field}</span>)}</span></li>;
  return <div style={{ display: "grid", gap: 8 }}>
    {missing.length ? <Alert tone="bad">{t("Enable these fields in ResellAPI → API Manage → API Permissions → List Products")}: <strong>{missing.join(", ")}</strong></Alert> : <Alert tone="ok">{t("All fields needed for import are returned.")}</Alert>}
    {usefulMissing.length ? <Alert tone="warn">{t("Optional fields not returned (filters and details will be limited)")}: {usefulMissing.join(", ")}</Alert> : null}
    <ul className="dsb-checks">
      {row(`${t("List products")} · ${t("required")}`, report.list.required)}
      {row(`${t("List products")} · ${t("optional")}`, report.list.useful)}
      {report.detail.keys.length ? row(`${t("Product detail")} · ${t("required")}`, report.detail.required) : null}
    </ul>
    <small className="dsb-empty" style={{ textAlign: "left", padding: 0 }}>{t("Fields returned")}: {report.list.keys.join(", ") || "—"}</small>
  </div>;
}

/** Test connection (Master Admin) and manual sync buttons. */
export function RaHealthActions({ master }: { master: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  async function test() {
    setBusy("test"); setMessage(null);
    try {
      const result = await request<{ connected: boolean; error?: string; steps?: Array<{ endpoint: string; ok: boolean; note: string }> }>(API, { action: "test" });
      setMessage({
        tone: result.connected ? "ok" : "bad",
        text: <>{result.connected ? t("Connected to ResellAPI.") : result.error ?? t("Some checks failed.")}{result.steps?.length ? <ul>{result.steps.map((step) => <li key={step.endpoint}>{step.ok ? "✓" : "✗"} {step.endpoint}: {step.note}</li>)}</ul> : null}</>
      });
      router.refresh();
    } catch (error) { setMessage({ tone: "bad", text: errorText(error, t("Test failed.")) }); } finally { setBusy(null); }
  }
  async function sync(part: "catalog" | "products" | "changes") {
    setBusy(part); setMessage(null);
    try {
      const { result: r } = await request<{ result: Record<string, unknown> }>(API, { action: "sync", part });
      const text = part === "catalog" ? `${t("Catalog pages fetched")}: ${String(r.pages ?? 0)} · ${t("products stored")}: ${String(r.stored ?? 0)}${r.done ? ` · ${t("catalog up to date")}` : ` · ${t("more pages next run")}`}`
        : part === "products" ? `${t("Imported products checked")}: ${String(r.checked ?? 0)} · ${t("changed")}: ${String(r.changed ?? 0)}${r.notFound ? ` · ${t("not found")}: ${String(r.notFound)}` : ""}`
          : `${t("Price & stock changes received")}: ${String(r.received ?? 0)} · ${t("imported products changed")}: ${String(r.changed ?? 0)}`;
      setMessage({ tone: "ok", text });
      router.refresh();
    } catch (error) { setMessage({ tone: "bad", text: errorText(error, t("Sync failed.")) }); } finally { setBusy(null); }
  }
  if (!master) return <p className="dsb-empty">{t("Only the Master Admin can test the connection or run a sync.")}</p>;
  return <div style={{ display: "grid", gap: 12 }}>
    <div className="dsb-actions">
      <button className="dsb-btn" type="button" onClick={test} disabled={busy !== null}>{busy === "test" ? <Spinner /> : <PlugZap size={16} aria-hidden />}{busy === "test" ? t("Testing…") : t("Test connection")}</button>
      <button className="dsb-btn" type="button" onClick={() => sync("catalog")} disabled={busy !== null}>{busy === "catalog" ? <Spinner /> : <RefreshCw size={16} aria-hidden />}{t("Sync catalog")}</button>
      <button className="dsb-btn" type="button" onClick={() => sync("changes")} disabled={busy !== null}>{busy === "changes" ? <Spinner /> : <RefreshCw size={16} aria-hidden />}{t("Sync price & stock changes")}</button>
      <button className="dsb-btn" type="button" onClick={() => sync("products")} disabled={busy !== null}>{busy === "products" ? <Spinner /> : <RefreshCw size={16} aria-hidden />}{t("Refresh imported products")}</button>
    </div>
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </div>;
}

type StoreOption = { id: string; name: string; kind: "marketplace" | "subadmin"; owner: string | null; products: number };
let storeCache: Promise<StoreOption[]> | null = null;

export function RaStoreSelect({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const { t } = useI18n();
  const [stores, setStores] = useState<StoreOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    storeCache ??= request<{ stores: StoreOption[] }>(`${API}?view=stores`).then((result) => result.stores).catch((reason: unknown) => { storeCache = null; throw reason; });
    storeCache.then((list) => { if (live) setStores(list); }).catch((reason: unknown) => { if (live) setError(errorText(reason, "Could not load stores.")); });
    return () => { live = false; };
  }, []);
  if (error) return <Alert tone="bad">{error}</Alert>;
  const option = (store: StoreOption) => <option key={store.id} value={store.id}>{store.name}{store.owner && store.kind !== "marketplace" ? ` — ${store.owner}` : ""} ({store.products})</option>;
  return <select className="dsb-select" value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled || !stores}>
    {!stores ? <option value={value}>{t("Loading stores…")}</option> : <>
      <option value="">{t("Choose a store")}</option>
      {value && !stores.some((store) => store.id === value) ? <option value={value}>{t("Unavailable store")}</option> : null}
      {stores.filter((store) => store.kind === "marketplace").length ? <optgroup label={t("Marketplace")}>{stores.filter((store) => store.kind === "marketplace").map(option)}</optgroup> : null}
      {stores.filter((store) => store.kind === "subadmin").length ? <optgroup label={t("Sub-Admin stores")}>{stores.filter((store) => store.kind === "subadmin").map(option)}</optgroup> : null}
    </>}
  </select>;
}

export type RaSettingsValue = { enabled: boolean; markupPercent: number; inStockQuantity: number; defaultVendorId: string | null };

export function RaSettingsForm({ initial }: { initial: RaSettingsValue }) {
  const { t } = useI18n();
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const dirty = JSON.stringify(value) !== JSON.stringify(initial);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage(null);
    try { await request(API, { action: "settings", ...value }); setMessage({ tone: "ok", text: t("Settings saved.") }); router.refresh(); }
    catch (reason) { setMessage({ tone: "bad", text: errorText(reason, t("Could not save.")) }); } finally { setBusy(false); }
  }
  return <form onSubmit={save} style={{ display: "grid", gap: 14 }}>
    <label className="dsb-switch"><span><strong>{t("Integration enabled")}</strong><small>{t("Switch off to pause all ResellAPI requests.")}</small></span><input type="checkbox" role="switch" checked={value.enabled} onChange={(event) => setValue({ ...value, enabled: event.target.checked })} /></label>
    <label className="dsb-field">{t("Default store for imported products")}
      <RaStoreSelect value={value.defaultVendorId ?? ""} onChange={(defaultVendorId) => setValue({ ...value, defaultVendorId: defaultVendorId || null })} />
      <small>{t("Pre-selected when importing. Only GramerBazaar-owned stores.")}</small>
    </label>
    <div className="dsb-fields">
      <label className="dsb-field">{t("Markup %")}<input className="dsb-input" type="number" min={0} max={300} value={value.markupPercent} onChange={(event) => setValue({ ...value, markupPercent: Number(event.target.value) })} /><small>{t("Used when ResellAPI returns no suggested price above cost.")}</small></label>
      <label className="dsb-field">{t("Quantity shown while in stock")}<input className="dsb-input" type="number" min={1} max={1000} value={value.inStockQuantity} onChange={(event) => setValue({ ...value, inStockQuantity: Number(event.target.value) })} /><small>{t("Used only when ResellAPI says in stock without a quantity.")}</small></label>
    </div>
    <Alert tone="info">{t("ResellAPI is a product data API: orders are never sent automatically. Each order is fulfilled by hand with the supplier source.")}</Alert>
    <div className="dsb-actions"><button className="dsb-btn primary" type="submit" disabled={busy || !dirty}>{busy ? <Spinner /> : <Check size={16} aria-hidden />}{busy ? t("Saving…") : t("Save settings")}</button>{dirty ? <span className="dsb-badge warn">{t("Unsaved changes")}</span> : null}</div>
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </form>;
}

type Gross = { difference: number; margin: number } | null;
type BrowseItem = { slug: string; name: string; image: string | null; images: number; category: string | null; source: string | null; cost: number | null; suggestedPrice: number | null; minimumPrice: number | null; sellingPrice: number | null; gross: Gross; inStock: boolean | null; stock: number | null; variants: number; problems: string[]; importedProductId: string | null };
type BrowseData = { items: BrowseItem[]; page: number; lastPage: number; total: number; catalogTotal: number | null; catalogSyncedAt: string | null; catalogInProgress: boolean };
type Variant = { key: string; label: string; cost: number | null; inStock: boolean | null; stock: number | null };
type Detail = { slug: string; name: string; category: string | null; source: string | null; sourceProductId: string | null; images: string[]; variants: Variant[]; description: string | null; cost: number | null; suggestedPrice: number | null; minimumPrice: number | null; sellingPrice: number | null; gross: Gross; inStock: boolean | null; stock: number | null; problems: string[] };
type ImportResult = { slug: string; ok: boolean; productId?: string; name?: string; price?: number; published?: boolean; error?: string };
type Filters = { categories: Array<{ name: string; count: number }>; sources: Array<{ slug: string; name: string; count: number }> };

const BATCH = 5;
const stockText = (t: (key: string) => string, inStock: boolean | null, stock: number | null) => inStock === false || stock === 0 ? t("Out of stock") : stock !== null ? `${stock} ${t("in stock")}` : inStock ? t("In stock") : t("Stock not returned");

/** Browse / search the local catalog copy (and the live API), view details, set the price and import into a store. */
export function RaCatalogBrowser({ defaultStoreId, master }: { defaultStoreId: string; master: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [storeId, setStoreId] = useState(defaultStoreId);
  const [filters, setFilters] = useState<Filters>({ categories: [], sources: [] });
  const [category, setCategory] = useState("");
  const [source, setSource] = useState("");
  const [search, setSearch] = useState("");
  const [inStockOnly, setInStockOnly] = useState(true);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<BrowseData | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState<Message>(null);

  const loadFilters = useCallback(() => { request<Filters>(`${API}/products?view=filters`).then(setFilters).catch(() => undefined); }, []);
  useEffect(() => { loadFilters(); }, [loadFilters]);

  const load = useCallback(async (nextPage: number, keepMessage = false) => {
    setLoading(true);
    if (!keepMessage) setMessage(null);
    try {
      const params = new URLSearchParams({ page: String(nextPage) });
      if (category) params.set("category", category);
      if (source) params.set("source", source);
      if (search.trim()) params.set("search", search.trim());
      if (inStockOnly) params.set("stock", "in");
      setData(await request<BrowseData>(`${API}/products?${params}`));
      setPage(nextPage); setSelected([]);
    } catch (reason) { setMessage({ tone: "bad", text: errorText(reason, t("Could not load products.")) }); } finally { setLoading(false); }
  }, [category, source, search, inStockOnly, t]);

  useEffect(() => { void load(1); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- first page once on open

  async function searchLive() {
    if (!search.trim()) { setMessage({ tone: "warn", text: t("Type a product name to search ResellAPI.") }); return; }
    setLoading(true); setMessage(null);
    try {
      const result = await request<{ stored: number; total: number | null; message: string | null }>(API, { action: "search", search: search.trim() });
      setMessage({ tone: result.stored ? "ok" : "warn", text: result.stored ? `${t("ResellAPI search")}: ${result.stored} ${t("products added to the list")}${result.total !== null ? ` (${result.total} ${t("matches")})` : ""}` : `${t("No matches among the products selected in ResellAPI → My Products.")}${result.message ? ` (${result.message})` : ""}` });
      loadFilters();
    } catch (reason) { setMessage({ tone: "bad", text: errorText(reason, t("Search failed.")) }); } finally { setLoading(false); }
    await load(1, true);
  }

  async function openDetail(slug: string) {
    try { setDetail(await request<Detail>(`${API}/products?slug=${encodeURIComponent(slug)}`)); } catch (reason) { setMessage({ tone: "bad", text: errorText(reason, t("Could not load the product.")) }); }
  }

  const importable = (data?.items ?? []).filter((item) => !item.importedProductId && item.problems.length === 0);
  const allSelected = importable.length > 0 && importable.every((item) => selected.includes(item.slug));
  const toggle = (slug: string) => setSelected((current) => current.includes(slug) ? current.filter((entry) => entry !== slug) : [...current, slug]);
  const priceIssue = (item: BrowseItem) => {
    const raw = prices[item.slug];
    if (!raw) return null;
    const value = Number(raw);
    return !Number.isInteger(value) || value <= 0 ? t("Whole Taka only") : item.minimumPrice !== null && value < item.minimumPrice ? `${t("Minimum")} ${taka(item.minimumPrice)}` : null;
  };

  async function importSelected() {
    const slugs = [...selected];
    if (!slugs.length) return;
    if (!storeId) { setMessage({ tone: "warn", text: t("Choose the store that will sell these products.") }); return; }
    const bySlug = new Map((data?.items ?? []).map((item) => [item.slug, item]));
    const bad = slugs.map((slug) => bySlug.get(slug)).filter((item): item is BrowseItem => Boolean(item && priceIssue(item)));
    if (bad.length) { setMessage({ tone: "warn", text: <>{t("Fix the selling price first")}: {bad.map((item) => item.name).join(", ")}</> }); return; }
    setMessage(null);
    setProgress({ done: 0, total: slugs.length });
    const results: ImportResult[] = [];
    try {
      for (let index = 0; index < slugs.length; index += BATCH) {
        const batch = slugs.slice(index, index + BATCH);
        const batchPrices = Object.fromEntries(batch.filter((slug) => prices[slug]).map((slug) => [slug, Number(prices[slug])]));
        const response = await request<{ results: ImportResult[] }>(API, { action: "import", slugs: batch, vendorId: storeId, ...(Object.keys(batchPrices).length ? { prices: batchPrices } : {}) });
        results.push(...response.results);
        setProgress({ done: Math.min(slugs.length, index + batch.length), total: slugs.length });
      }
    } catch (reason) {
      results.push(...slugs.filter((slug) => !results.some((row) => row.slug === slug)).map((slug) => ({ slug, ok: false, error: errorText(reason, "Import failed.") })));
    }
    const ok = results.filter((row) => row.ok);
    const failed = results.filter((row) => !row.ok);
    const waiting = ok.filter((row) => !row.published).length;
    setMessage({
      tone: failed.length ? (ok.length ? "warn" : "bad") : "ok",
      text: <>
        {ok.length ? <strong>{ok.length} {t("product(s) imported.")} {waiting ? `${waiting} ${t("waiting for approval.")}` : t("They are live on GramerBazaar.com now.")}</strong> : <strong>{t("No products were imported.")}</strong>}
        {ok.length ? <ul>{ok.slice(0, 10).map((row) => <li key={row.slug}><a href={`/products/${row.productId}`} target="_blank" rel="noreferrer">{row.name}</a> · {taka(row.price)}</li>)}</ul> : null}
        {failed.length ? <ul>{failed.map((row) => <li key={row.slug}>{row.slug}: {row.error}</li>)}</ul> : null}
      </>
    });
    setProgress(null);
    router.refresh();
    await load(page, true);
  }

  const busy = loading || progress !== null;
  const prices3 = (cost: number | null, suggested: number | null, selling: number | null, gross: Gross) => <div className="dsb-prices">
    <span>{t("Supplier price")}<b>{taka(cost)}</b></span>
    <span>{t("Suggested")}<b>{taka(suggested)}</b></span>
    <span className="ours">{t("Our price")}<b>{taka(selling)}</b>{gross ? <small>{taka(gross.difference)} · {gross.margin}%</small> : null}</span>
  </div>;

  return <div>
    <div style={{ marginBottom: 14 }}><Alert tone="info">{t("ResellAPI lists only the products you selected in ResellAPI → My Products (Trial plan: up to 100). Select products there first, then press “Sync catalog”.")}</Alert></div>
    {data && !data.catalogSyncedAt && data.total === 0 ? <div style={{ marginBottom: 14 }}><Alert tone="info">{data.catalogInProgress ? t("The catalog copy is still being filled. More products appear every 30 minutes.") : t("The catalog copy is empty. Search ResellAPI by name, press “Sync catalog” (Master Admin) or wait for the scheduled sync.")}</Alert></div> : null}
    <form className="dsb-toolbar" onSubmit={(event) => { event.preventDefault(); void load(1); }}>
      <label className="dsb-field">{t("Category")}
        <select className="dsb-select" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">{t("All categories")}</option>
          {filters.categories.map((entry) => <option key={entry.name} value={entry.name}>{entry.name} ({entry.count})</option>)}
        </select>
      </label>
      <label className="dsb-field">{t("Supplier source")}
        <select className="dsb-select" value={source} onChange={(event) => setSource(event.target.value)}>
          <option value="">{t("All sources")}</option>
          {filters.sources.map((entry) => <option key={entry.slug} value={entry.slug}>{entry.name} ({entry.count})</option>)}
        </select>
      </label>
      <label className="dsb-field">{t("Search")}
        <span className="dsb-search"><Search size={16} aria-hidden /><input className="dsb-input" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={100} placeholder={t("Product name")} /></span>
      </label>
      <label className="dsb-field" style={{ alignSelf: "end" }}><span><input className="dsb-check" type="checkbox" checked={inStockOnly} onChange={(event) => setInStockOnly(event.target.checked)} /> {t("In stock only")}</span></label>
      <button className="dsb-btn primary" type="submit" disabled={busy}>{loading ? <Spinner /> : <Search size={16} aria-hidden />}{t("Show products")}</button>
      <button className="dsb-btn" type="button" disabled={busy} onClick={searchLive} title={t("Search ResellAPI directly and add the results to the list")}><CloudDownload size={16} aria-hidden />{t("Search ResellAPI")}</button>
    </form>
    <label className="dsb-field" style={{ marginBottom: 14, maxWidth: 520 }}>{t("Import into store")}
      <RaStoreSelect value={storeId} onChange={setStoreId} disabled={busy} />
      <small>{master ? t("Shown to customers as \"Sold by\". Imports are published immediately.") : t("Shown to customers as \"Sold by\". Your imports wait for Master Admin approval.")} {t("Only GramerBazaar-owned stores: no vendor payout is made for supplier products.")}</small>
    </label>

    {message ? <div style={{ marginBottom: 14 }}><Alert tone={message.tone}>{message.text}</Alert></div> : null}

    {detail ? <section className="dsb-detail" aria-label={t("Product details")}>
      <div className="dsb-card-head" style={{ margin: 0 }}><div><h3 style={{ margin: 0 }}>{detail.name}</h3><small>{detail.slug}{detail.source ? ` · ${detail.source}` : ""}{detail.sourceProductId ? ` #${detail.sourceProductId}` : ""}{detail.category ? ` · ${detail.category}` : ""}</small></div><button className="dsb-btn sm icon" type="button" aria-label={t("Close")} onClick={() => setDetail(null)}><X size={15} aria-hidden /></button></div>
      <div className="dsb-detail-images">{detail.images.map((url) => <img key={url} src={url} alt="" loading="lazy" />)}</div>
      {prices3(detail.cost, detail.suggestedPrice, detail.sellingPrice, detail.gross)}
      <div className="dsb-actions"><span className={`dsb-badge ${detail.inStock === false || detail.stock === 0 ? "warn" : "ok"}`}>{stockText(t, detail.inStock, detail.stock)}</span>{detail.variants.map((variant) => <span key={variant.key} className="dsb-badge info">{variant.label}{variant.cost !== null ? ` · ${taka(variant.cost)}` : ""}{variant.inStock === false ? ` · ${t("Out of stock")}` : ""}</span>)}</div>
      {detail.problems.length ? <Alert tone="warn">{t("Not importable")}: {detail.problems.join(", ")}</Alert> : null}
      {detail.description ? <div className="dsb-detail-text" dangerouslySetInnerHTML={{ __html: detail.description }} /> : null}
    </section> : null}

    {loading && !data ? <div className="dsb-products">{Array.from({ length: 8 }, (_, index) => <div key={index} className="dsb-skeleton" />)}</div> : null}

    {data ? (data.items.length === 0 ? <p className="dsb-empty">{t("No products found.")}</p> : <>
      <div className="dsb-listbar">
        <label><input className="dsb-check" type="checkbox" checked={allSelected} disabled={!importable.length || busy} onChange={() => setSelected(allSelected ? [] : importable.map((item) => item.slug))} />{t("Select all")} <span className="dsb-badge info">{selected.length} {t("selected")}</span></label>
        <button className="dsb-btn primary" type="button" disabled={busy || !selected.length} onClick={importSelected}>{progress ? <Spinner /> : <Download size={16} aria-hidden />}{t("Import Selected")} ({selected.length})</button>
      </div>
      {progress ? <div style={{ display: "grid", gap: 4, marginBottom: 12 }}><small>{t("Importing")} {progress.done}/{progress.total}…</small><div className="dsb-progress"><span style={{ width: `${(progress.done / progress.total) * 100}%` }} /></div></div> : null}
      <div className="dsb-products" aria-busy={loading}>
        {data.items.map((item) => {
          const imported = Boolean(item.importedProductId);
          const blocked = item.problems.length > 0;
          const isSelected = selected.includes(item.slug);
          const issue = priceIssue(item);
          return <article key={item.slug} className={`dsb-product${isSelected ? " selected" : ""}${imported ? " imported" : ""}`}>
            <div className="dsb-product-media">
              {item.image ? <img src={item.image} alt="" loading="lazy" /> : null}
              <input className="dsb-check" type="checkbox" aria-label={`${t("Select")} ${item.name}`} disabled={imported || blocked || busy} checked={isSelected} onChange={() => toggle(item.slug)} />
              {imported ? <span className="dsb-badge imported">{t("Imported")}</span> : blocked ? <span className="dsb-badge bad">{t("Not importable")}</span> : <span className="dsb-badge info">{t("Ready")}</span>}
            </div>
            <div className="dsb-product-body">
              <h3 className="dsb-product-title" title={item.name}>{item.name}</h3>
              <div className="dsb-product-meta">{item.source ?? "—"}{item.variants ? ` · ${item.variants} ${t("variants")}` : ""}{item.category ? ` · ${item.category}` : ""}</div>
              {prices3(item.cost, item.suggestedPrice, item.sellingPrice, item.gross)}
              {!imported && !blocked && item.sellingPrice !== null ? <label className="dsb-field" style={{ marginTop: 8 }}><small>{t("Selling price (optional, ৳)")}</small>
                <input className="dsb-input" inputMode="numeric" placeholder={String(item.sellingPrice)} value={prices[item.slug] ?? ""} onChange={(event) => setPrices((current) => ({ ...current, [item.slug]: event.target.value.replace(/[^\d]/g, "") }))} aria-invalid={Boolean(issue)} />
                {issue ? <small style={{ color: "var(--dsb-bad)" }}>{issue}</small> : <small>{t("Minimum")} {taka(item.minimumPrice)}</small>}
              </label> : null}
              {blocked ? <small className="dsb-product-meta">{item.problems.join(", ")}</small> : null}
            </div>
            <div className="dsb-product-foot" style={{ flexWrap: "wrap" }}>
              <span className={`dsb-badge ${item.inStock === false || item.stock === 0 ? "warn" : "ok"}`}>{stockText(t, item.inStock, item.stock)}</span>
              <button className="dsb-btn sm" type="button" onClick={() => openDetail(item.slug)}><Eye size={13} aria-hidden />{t("Details")}</button>
              {imported ? <a className="dsb-btn sm primary" href={`/products/${item.importedProductId}`} target="_blank" rel="noreferrer"><ExternalLink size={13} aria-hidden />{t("View Product")}</a> : null}
            </div>
          </article>;
        })}
      </div>
      <div className="dsb-pager">
        <button className="dsb-btn primary" type="button" disabled={busy || page <= 1} onClick={() => load(page - 1)}><ChevronLeft size={15} aria-hidden />{t("Previous Page")}</button>
        <span>{t("Page")} {page} / {data.lastPage} · {data.total} {t("products")}</span>
        <button className="dsb-btn primary" type="button" disabled={busy || page >= data.lastPage} onClick={() => load(page + 1)}>{t("Next Page")}<ChevronRight size={15} aria-hidden /></button>
      </div>
    </>) : null}
  </div>;
}

/** Selling price edit on an imported product (Master Admin). Locked prices are never changed by the sync. */
export function RaPriceEditor({ productId, price, minimum, locked }: { productId: string; price: number; minimum: number; locked: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [value, setValue] = useState(String(price));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(next: number | null) {
    setBusy(true); setError(null);
    try { await request(API, { action: "price", productId, price: next }); router.refresh(); } catch (reason) { setError(errorText(reason, t("Could not save."))); } finally { setBusy(false); }
  }
  const number = Number(value);
  const invalid = !Number.isInteger(number) || number < minimum;
  return <div style={{ display: "grid", gap: 4 }}>
    <div className="dsb-price-edit">
      <input className="dsb-input" inputMode="numeric" aria-label={t("Selling price")} value={value} onChange={(event) => setValue(event.target.value.replace(/[^\d]/g, ""))} />
      <button className="dsb-btn sm primary" type="button" disabled={busy || invalid || number === price} onClick={() => save(number)}>{busy ? <Spinner /> : <Lock size={13} aria-hidden />}{t("Save")}</button>
      {locked ? <button className="dsb-btn sm" type="button" title={t("Use the automatic price again")} disabled={busy} onClick={() => save(null)}><Unlock size={13} aria-hidden />{t("Auto")}</button> : null}
    </div>
    <small>{locked ? t("Fixed by admin") : t("Automatic")} · {t("Minimum")} {taka(minimum)}</small>
    {error ? <small style={{ color: "var(--dsb-bad)" }}>{error}</small> : null}
  </div>;
}
