"use client";
/* eslint-disable @next/next/no-img-element -- admin-only preview of remote supplier images */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Download, ExternalLink, Eye, Loader2, Lock, PlugZap, RefreshCw, Search, Send, Unlock, X } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { Alert } from "@/components/AdminAlert";

const API = "/api/admin/dropshipping-bd";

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

export { Alert };

const Spinner = () => <Loader2 size={16} className="dsb-spin" aria-hidden />;

/** Test connection (Master Admin) and manual sync buttons. */
export function DsbdHealthActions({ master }: { master: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  async function test() {
    setBusy("test"); setMessage(null);
    try {
      const result = await request<{ connected: boolean; cities?: number; error?: string }>(API, { action: "test" });
      setMessage(result.connected ? { tone: "ok", text: <>{t("Connected to Dropshipping.com.bd.")} {t("Delivery cities")}: <strong>{result.cities}</strong></> } : { tone: "bad", text: result.error ?? t("Not connected.") });
      router.refresh();
    } catch (error) { setMessage({ tone: "bad", text: errorText(error, t("Test failed.")) }); } finally { setBusy(null); }
  }
  async function sync(part: "catalog" | "products" | "orders") {
    setBusy(part); setMessage(null);
    try {
      const result = await request<{ result: Record<string, unknown> }>(API, { action: "sync", part });
      const r = result.result;
      const text = part === "catalog" ? `${t("Catalog pages fetched")}: ${String(r.pages ?? 0)} · ${t("products stored")}: ${String(r.stored ?? 0)}${r.done ? ` · ${t("catalog up to date")}` : ` · ${t("more pages next run")}`}`
        : part === "products" ? `${t("Imported products checked")}: ${String(r.checked ?? 0)} · ${t("changed")}: ${String(r.changed ?? 0)}${r.notFound ? ` · ${t("not found")}: ${String(r.notFound)}` : ""}`
          : `${t("Supplier orders checked")}: ${String(r.checked ?? 0)} · ${t("updated")}: ${String(r.updated ?? 0)}`;
      setMessage({ tone: "ok", text });
      router.refresh();
    } catch (error) { setMessage({ tone: "bad", text: errorText(error, t("Sync failed.")) }); } finally { setBusy(null); }
  }
  if (!master) return <p className="dsb-empty">{t("Only the Master Admin can test the connection or run a sync.")}</p>;
  return <div style={{ display: "grid", gap: 12 }}>
    <div className="dsb-actions">
      <button className="dsb-btn" type="button" onClick={test} disabled={busy !== null}>{busy === "test" ? <Spinner /> : <PlugZap size={16} aria-hidden />}{busy === "test" ? t("Testing…") : t("Test connection")}</button>
      <button className="dsb-btn" type="button" onClick={() => sync("catalog")} disabled={busy !== null}>{busy === "catalog" ? <Spinner /> : <RefreshCw size={16} aria-hidden />}{t("Sync catalog")}</button>
      <button className="dsb-btn" type="button" onClick={() => sync("products")} disabled={busy !== null}>{busy === "products" ? <Spinner /> : <RefreshCw size={16} aria-hidden />}{t("Sync stock & prices")}</button>
      <button className="dsb-btn" type="button" onClick={() => sync("orders")} disabled={busy !== null}>{busy === "orders" ? <Spinner /> : <RefreshCw size={16} aria-hidden />}{t("Sync order status")}</button>
    </div>
    <small className="dsb-empty" style={{ textAlign: "left", padding: 0 }}>{t("The supplier allows 5 requests per minute, so each button makes at most 2 requests.")}</small>
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </div>;
}

export type StoreOption = { id: string; name: string; kind: "marketplace" | "subadmin" | "vendor"; owner: string | null; products: number };

let storeCache: Promise<StoreOption[]> | null = null;
function useStores() {
  const [stores, setStores] = useState<StoreOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    storeCache ??= request<{ stores: StoreOption[] }>(`${API}?view=stores`).then((result) => result.stores).catch((reason: unknown) => { storeCache = null; throw reason; });
    storeCache.then((list) => { if (live) setStores(list); }).catch((reason: unknown) => { if (live) setError(errorText(reason, "Could not load stores.")); });
    return () => { live = false; };
  }, []);
  return { stores, error };
}

export function DsbdStoreSelect({ value, onChange, disabled, id }: { value: string; onChange: (value: string) => void; disabled?: boolean; id?: string }) {
  const { t } = useI18n();
  const { stores, error } = useStores();
  if (error) return <Alert tone="bad">{error}</Alert>;
  const group = (kind: StoreOption["kind"]) => (stores ?? []).filter((store) => store.kind === kind);
  const option = (store: StoreOption) => <option key={store.id} value={store.id}>{store.name}{store.owner && store.kind !== "marketplace" ? ` — ${store.owner}` : ""} ({store.products})</option>;
  return <select id={id} className="dsb-select" value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled || !stores}>
    {!stores ? <option value={value}>{t("Loading stores…")}</option> : <>
      <option value="">{t("Choose a store")}</option>
      {value && !stores.some((store) => store.id === value) ? <option value={value}>{t("Unavailable store")}</option> : null}
      {group("marketplace").length ? <optgroup label={t("Marketplace")}>{group("marketplace").map(option)}</optgroup> : null}
      {group("subadmin").length ? <optgroup label={t("Sub-Admin stores")}>{group("subadmin").map(option)}</optgroup> : null}
      {group("vendor").length ? <optgroup label={t("Vendor stores")}>{group("vendor").map(option)}</optgroup> : null}
    </>}
  </select>;
}

export type DsbdSettingsValue = { enabled: boolean; markupPercent: number; inStockQuantity: number; defaultVendorId: string | null };

export function DsbdSettingsForm({ initial }: { initial: DsbdSettingsValue }) {
  const { t } = useI18n();
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const dirty = JSON.stringify(value) !== JSON.stringify(initial);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage(null);
    try {
      await request(API, { action: "settings", ...value });
      setMessage({ tone: "ok", text: t("Settings saved.") });
      router.refresh();
    } catch (reason) { setMessage({ tone: "bad", text: errorText(reason, t("Could not save.")) }); } finally { setBusy(false); }
  }
  return <form onSubmit={save} style={{ display: "grid", gap: 14 }}>
    <label className="dsb-switch"><span><strong>{t("Integration enabled")}</strong><small>{t("Switch off to pause all Dropshipping.com.bd requests.")}</small></span><input type="checkbox" role="switch" checked={value.enabled} onChange={(event) => setValue({ ...value, enabled: event.target.checked })} /></label>
    <label className="dsb-field">{t("Default store for imported products")}
      <DsbdStoreSelect value={value.defaultVendorId ?? ""} onChange={(defaultVendorId) => setValue({ ...value, defaultVendorId: defaultVendorId || null })} />
      <small>{t("Pre-selected when importing. You can pick another store each time.")}</small>
    </label>
    <div className="dsb-fields">
      <label className="dsb-field">{t("Markup %")}<input className="dsb-input" type="number" min={0} max={300} value={value.markupPercent} onChange={(event) => setValue({ ...value, markupPercent: Number(event.target.value) })} /><small>{t("Used when the supplier's suggested price is below cost + 10%.")}</small></label>
      <label className="dsb-field">{t("Quantity shown while in stock")}<input className="dsb-input" type="number" min={1} max={1000} value={value.inStockQuantity} onChange={(event) => setValue({ ...value, inStockQuantity: Number(event.target.value) })} /><small>{t("The supplier only says in stock or out of stock, not how many.")}</small></label>
    </div>
    <Alert tone="info">{t("Automatic order sending is off. Orders are sent one by one with “Send to supplier” until automatic fulfillment is approved.")}</Alert>
    <div className="dsb-actions"><button className="dsb-btn primary" type="submit" disabled={busy || !dirty}>{busy ? <Spinner /> : <Check size={16} aria-hidden />}{busy ? t("Saving…") : t("Save settings")}</button>{dirty ? <span className="dsb-badge warn">{t("Unsaved changes")}</span> : null}</div>
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </form>;
}

type BrowseItem = { code: number; name: string; image: string | null; images: number; category: string | null; cost: number; suggestedPrice: number | null; minimumPrice: number; sellingPrice: number; available: boolean; inStock: boolean; variants: number; problems: string[]; importedProductId: string | null };
type BrowseData = { items: BrowseItem[]; page: number; lastPage: number; total: number; catalogTotal: number | null; catalogSyncedAt: string | null; catalogInProgress: boolean };
type Detail = { code: number; name: string; category: string | null; images: string[]; variants: Array<{ variantId: number; attribute: string; value: string }>; description: string; cost: number; suggestedPrice: number | null; minimumPrice: number; sellingPrice: number; available: boolean; inStock: boolean };
type ImportResult = { code: number; ok: boolean; productId?: string; name?: string; price?: number; published?: boolean; error?: string };

const BATCH = 10;

/** Browse / search the local catalog copy, view details, edit the price and import into a store. */
export function DsbdCatalogBrowser({ defaultStoreId, master }: { defaultStoreId: string; master: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [storeId, setStoreId] = useState(defaultStoreId);
  const [categories, setCategories] = useState<Array<{ name: string; count: number }>>([]);
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [inStockOnly, setInStockOnly] = useState(true);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<BrowseData | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [prices, setPrices] = useState<Record<number, string>>({});
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState<Message>(null);

  useEffect(() => { request<{ categories: Array<{ name: string; count: number }> }>(`${API}/products?view=categories`).then((result) => setCategories(result.categories)).catch(() => undefined); }, []);

  const load = useCallback(async (nextPage: number, keepMessage = false) => {
    setLoading(true);
    if (!keepMessage) setMessage(null);
    try {
      const params = new URLSearchParams({ page: String(nextPage) });
      if (category) params.set("category", category);
      if (search.trim()) params.set("search", search.trim());
      if (inStockOnly) params.set("stock", "in");
      setData(await request<BrowseData>(`${API}/products?${params}`));
      setPage(nextPage); setSelected([]);
    } catch (reason) { setMessage({ tone: "bad", text: errorText(reason, t("Could not load products.")) }); } finally { setLoading(false); }
  }, [category, search, inStockOnly, t]);

  useEffect(() => { void load(1); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- first page once on open

  async function openDetail(code: number) {
    try { setDetail(await request<Detail>(`${API}/products?code=${code}`)); } catch (reason) { setMessage({ tone: "bad", text: errorText(reason, t("Could not load the product.")) }); }
  }

  const importable = (data?.items ?? []).filter((item) => !item.importedProductId && item.problems.length === 0);
  const allSelected = importable.length > 0 && importable.every((item) => selected.includes(item.code));
  const toggle = (code: number) => setSelected((current) => current.includes(code) ? current.filter((entry) => entry !== code) : [...current, code]);
  const priceIssue = (item: BrowseItem) => {
    const raw = prices[item.code];
    if (!raw) return null;
    const value = Number(raw);
    return !Number.isInteger(value) || value <= 0 ? t("Whole Taka only") : value < item.minimumPrice ? `${t("Minimum")} ${taka(item.minimumPrice)}` : null;
  };

  async function importSelected() {
    const codes = [...selected];
    if (!codes.length) return;
    if (!storeId) { setMessage({ tone: "warn", text: t("Choose the store that will sell these products.") }); return; }
    const byCode = new Map((data?.items ?? []).map((item) => [item.code, item]));
    const bad = codes.map((code) => byCode.get(code)).filter((item): item is BrowseItem => Boolean(item && priceIssue(item)));
    if (bad.length) { setMessage({ tone: "warn", text: <>{t("Fix the selling price first")}: {bad.map((item) => item.name).join(", ")}</> }); return; }
    setMessage(null);
    setProgress({ done: 0, total: codes.length });
    const results: ImportResult[] = [];
    try {
      for (let index = 0; index < codes.length; index += BATCH) {
        const batch = codes.slice(index, index + BATCH);
        const batchPrices = Object.fromEntries(batch.filter((code) => prices[code]).map((code) => [String(code), Number(prices[code])]));
        const response = await request<{ results: ImportResult[] }>(API, { action: "import", codes: batch, vendorId: storeId, ...(Object.keys(batchPrices).length ? { prices: batchPrices } : {}) });
        results.push(...response.results);
        setProgress({ done: Math.min(codes.length, index + batch.length), total: codes.length });
      }
    } catch (reason) {
      results.push(...codes.filter((code) => !results.some((row) => row.code === code)).map((code) => ({ code, ok: false, error: errorText(reason, "Import failed.") })));
    }
    const ok = results.filter((row) => row.ok);
    const failed = results.filter((row) => !row.ok);
    const waiting = ok.filter((row) => !row.published).length;
    setMessage({
      tone: failed.length ? (ok.length ? "warn" : "bad") : "ok",
      text: <>
        {ok.length ? <strong>{ok.length} {t("product(s) imported.")} {waiting ? `${waiting} ${t("waiting for approval.")}` : t("They are live on GramerBazaar.com now.")}</strong> : <strong>{t("No products were imported.")}</strong>}
        {ok.length ? <ul>{ok.slice(0, 10).map((row) => <li key={row.code}><a href={`/products/${row.productId}`} target="_blank" rel="noreferrer">{row.name}</a> · {taka(row.price)}</li>)}</ul> : null}
        {failed.length ? <ul>{failed.map((row) => <li key={row.code}>#{row.code}: {row.error}</li>)}</ul> : null}
      </>
    });
    setProgress(null);
    router.refresh();
    await load(page, true);
  }

  const busy = loading || progress !== null;
  return <div>
    {data && !data.catalogSyncedAt ? <div style={{ marginBottom: 14 }}><Alert tone="info">{data.catalogInProgress ? t("The catalog copy is still being filled (the supplier allows 5 requests per minute). More products appear every 15 minutes.") : t("The catalog copy is empty. The Master Admin can press “Sync catalog”, or wait for the scheduled sync.")}</Alert></div> : null}
    <form className="dsb-toolbar" onSubmit={(event) => { event.preventDefault(); void load(1); }}>
      <label className="dsb-field">{t("Category")}
        <select className="dsb-select" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">{t("All categories")}</option>
          {categories.map((entry) => <option key={entry.name} value={entry.name}>{entry.name} ({entry.count})</option>)}
        </select>
      </label>
      <label className="dsb-field">{t("Search")}
        <span className="dsb-search"><Search size={16} aria-hidden /><input className="dsb-input" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={100} placeholder={t("Product name or code")} /></span>
      </label>
      <label className="dsb-field" style={{ alignSelf: "end" }}><span><input className="dsb-check" type="checkbox" checked={inStockOnly} onChange={(event) => setInStockOnly(event.target.checked)} /> {t("In stock only")}</span></label>
      <button className="dsb-btn primary" type="submit" disabled={busy}>{loading ? <Spinner /> : <Search size={16} aria-hidden />}{t("Show products")}</button>
    </form>
    <label className="dsb-field" style={{ marginBottom: 14, maxWidth: 520 }}>{t("Import into store")}
      <DsbdStoreSelect value={storeId} onChange={setStoreId} disabled={busy} />
      <small>{master ? t("Shown to customers as \"Sold by\". Imports are published immediately.") : t("Shown to customers as \"Sold by\". Your imports wait for Master Admin approval.")} {t("Only GramerBazaar-owned stores: no vendor payout is made for supplier products.")}</small>
    </label>

    {message ? <div style={{ marginBottom: 14 }}><Alert tone={message.tone}>{message.text}</Alert></div> : null}

    {detail ? <section className="dsb-detail" aria-label={t("Product details")}>
      <div className="dsb-card-head" style={{ margin: 0 }}><div><h3 style={{ margin: 0 }}>{detail.name}</h3><small>#{detail.code}{detail.category ? ` · ${detail.category}` : ""}</small></div><button className="dsb-btn sm icon" type="button" aria-label={t("Close")} onClick={() => setDetail(null)}><X size={15} aria-hidden /></button></div>
      <div className="dsb-detail-images">{detail.images.map((url) => <img key={url} src={url} alt="" loading="lazy" />)}</div>
      <div className="dsb-prices">
        <span>{t("Supplier price")}<b>{taka(detail.cost)}</b></span>
        <span>{t("Suggested selling price")}<b>{taka(detail.suggestedPrice)}</b></span>
        <span>{t("Minimum")}<b>{taka(detail.minimumPrice)}</b></span>
        <span className="ours">{t("Our price")}<b>{taka(detail.sellingPrice)}</b></span>
      </div>
      <div className="dsb-actions"><span className={`dsb-badge ${detail.available && detail.inStock ? "ok" : "warn"}`}>{!detail.available ? t("Not available") : detail.inStock ? t("In stock") : t("Out of stock")}</span>{detail.variants.map((variant) => <span key={variant.variantId} className="dsb-badge info">{variant.attribute}: {variant.value}</span>)}</div>
      <div className="dsb-detail-text" dangerouslySetInnerHTML={{ __html: detail.description }} />
    </section> : null}

    {loading && !data ? <div className="dsb-products">{Array.from({ length: 8 }, (_, index) => <div key={index} className="dsb-skeleton" />)}</div> : null}

    {data ? (data.items.length === 0 ? <p className="dsb-empty">{t("No products found.")}</p> : <>
      <div className="dsb-listbar">
        <label><input className="dsb-check" type="checkbox" checked={allSelected} disabled={!importable.length || busy} onChange={() => setSelected(allSelected ? [] : importable.map((item) => item.code))} />{t("Select all")} <span className="dsb-badge info">{selected.length} {t("selected")}</span></label>
        <button className="dsb-btn primary" type="button" disabled={busy || !selected.length} onClick={importSelected}>{progress ? <Spinner /> : <Download size={16} aria-hidden />}{t("Import Selected")} ({selected.length})</button>
      </div>
      {progress ? <div style={{ display: "grid", gap: 4, marginBottom: 12 }}><small>{t("Importing")} {progress.done}/{progress.total}…</small><div className="dsb-progress"><span style={{ width: `${(progress.done / progress.total) * 100}%` }} /></div></div> : null}
      <div className="dsb-products" aria-busy={loading}>
        {data.items.map((item) => {
          const imported = Boolean(item.importedProductId);
          const blocked = item.problems.length > 0;
          const isSelected = selected.includes(item.code);
          const issue = priceIssue(item);
          return <article key={item.code} className={`dsb-product${isSelected ? " selected" : ""}${imported ? " imported" : ""}`}>
            <div className="dsb-product-media">
              {item.image ? <img src={item.image} alt="" loading="lazy" /> : null}
              <input className="dsb-check" type="checkbox" aria-label={`${t("Select")} ${item.name}`} disabled={imported || blocked || busy} checked={isSelected} onChange={() => toggle(item.code)} />
              {imported ? <span className="dsb-badge imported">{t("Imported")}</span> : blocked ? <span className="dsb-badge bad">{t("Not importable")}</span> : <span className="dsb-badge info">{t("Ready")}</span>}
            </div>
            <div className="dsb-product-body">
              <h3 className="dsb-product-title" title={item.name}>{item.name}</h3>
              <div className="dsb-product-meta">#{item.code}{item.variants ? ` · ${item.variants} ${t("variants")}` : ""}{item.category ? ` · ${item.category}` : ""}</div>
              <div className="dsb-prices">
                <span>{t("Supplier price")}<b>{taka(item.cost)}</b></span>
                <span>{t("Suggested")}<b>{taka(item.suggestedPrice)}</b></span>
                <span className="ours">{t("Our price")}<b>{taka(item.sellingPrice)}</b></span>
              </div>
              {!imported && !blocked ? <label className="dsb-field" style={{ marginTop: 8 }}><small>{t("Selling price (optional, ৳)")}</small>
                <input className="dsb-input" inputMode="numeric" placeholder={String(item.sellingPrice)} value={prices[item.code] ?? ""} onChange={(event) => setPrices((current) => ({ ...current, [item.code]: event.target.value.replace(/[^\d]/g, "") }))} aria-invalid={Boolean(issue)} />
                {issue ? <small style={{ color: "var(--dsb-bad)" }}>{issue}</small> : <small>{t("Minimum")} {taka(item.minimumPrice)}</small>}
              </label> : null}
              {blocked ? <small className="dsb-product-meta">{item.problems.join(", ")}</small> : null}
            </div>
            <div className="dsb-product-foot">
              <span className={`dsb-badge ${item.available && item.inStock ? "ok" : "warn"}`}>{!item.available ? t("Not available") : item.inStock ? t("In stock") : t("Out of stock")}</span>
              <button className="dsb-btn sm" type="button" onClick={() => openDetail(item.code)}><Eye size={13} aria-hidden />{t("Details")}</button>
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
export function DsbdPriceEditor({ productId, price, minimum, locked }: { productId: string; price: number; minimum: number; locked: boolean }) {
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

type City = { cityId: number; name: string; deliveryCharge: number; subCities: Array<{ subCityId: number; name: string }> };

/** Manual "Send to supplier" (Master Admin) with city/area choice and a confirmation step. */
export function DsbdOrderSend({ orderId, orderNumber }: { orderId: string; orderNumber: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [cities, setCities] = useState<City[] | null>(null);
  const [cityId, setCityId] = useState("");
  const [subCityId, setSubCityId] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  async function start() {
    setOpen(true); setMessage(null);
    try {
      const result = await request<{ cityId: number | null; subCityId: number | null; cities: City[] }>(API, { action: "order-guess", orderId });
      setCities(result.cities);
      setCityId(result.cityId ? String(result.cityId) : ""); setSubCityId(result.subCityId ? String(result.subCityId) : "");
      if (!result.cities.length) setMessage({ tone: "warn", text: t("Delivery cities are not loaded yet. Press “Test connection” first.") });
    } catch (reason) { setMessage({ tone: "bad", text: errorText(reason, t("Could not load cities.")) }); }
  }
  async function send() {
    setBusy(true); setMessage(null);
    try {
      const result = await request<{ status: string; supplierOrderId: string | null; review?: string | null }>(API, { action: "order-send", orderId, cityId: Number(cityId), subCityId: Number(subCityId), confirm: true });
      setMessage({ tone: result.status === "SENT" ? "ok" : "warn", text: <>{t("Sent to the supplier")}: <strong>{result.supplierOrderId ?? "—"}</strong> ({result.status.replace(/_/g, " ")}){result.review ? ` · ${result.review}` : ""}</> });
      setConfirming(false);
      router.refresh();
    } catch (reason) { setMessage({ tone: "bad", text: errorText(reason, t("Sending failed.")) }); setConfirming(false); } finally { setBusy(false); }
  }
  if (!open) return <button className="dsb-btn sm primary" type="button" onClick={start}><Send size={13} aria-hidden />{t("Send to supplier")}</button>;
  const city = cities?.find((entry) => String(entry.cityId) === cityId);
  return <div className="dsb-order-form">
    <select className="dsb-select" aria-label={t("City")} value={cityId} onChange={(event) => { setCityId(event.target.value); setSubCityId(""); }} disabled={!cities || busy}>
      <option value="">{t("City")}</option>
      {(cities ?? []).map((entry) => <option key={entry.cityId} value={entry.cityId}>{entry.name} (৳{entry.deliveryCharge})</option>)}
    </select>
    <select className="dsb-select" aria-label={t("Area")} value={subCityId} onChange={(event) => setSubCityId(event.target.value)} disabled={!city || busy}>
      <option value="">{t("Area")}</option>
      {(city?.subCities ?? []).map((entry) => <option key={entry.subCityId} value={entry.subCityId}>{entry.name}</option>)}
    </select>
    {confirming
      ? <div className="dsb-actions"><button className="dsb-btn sm danger" type="button" disabled={busy} onClick={send}>{busy ? <Spinner /> : <Check size={13} aria-hidden />}{t("Yes, place order")} {orderNumber}</button><button className="dsb-btn sm" type="button" disabled={busy} onClick={() => setConfirming(false)}>{t("Cancel")}</button></div>
      : <div className="dsb-actions"><button className="dsb-btn sm primary" type="button" disabled={!cityId || !subCityId} onClick={() => setConfirming(true)}><Send size={13} aria-hidden />{t("Send")}</button><button className="dsb-btn sm" type="button" onClick={() => setOpen(false)}>{t("Cancel")}</button></div>}
    {confirming ? <small>{t("This places a real order with the supplier. It cannot be undone here.")}</small> : null}
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </div>;
}

/** After checking the supplier panel: record the supplier order ID, or mark as not sent. */
export function DsbdOrderResolve({ orderId }: { orderId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function resolve(supplierOrderId: string | null) {
    setBusy(true); setError(null);
    try { await request(API, { action: "order-resolve", orderId, supplierOrderId }); router.refresh(); } catch (reason) { setError(errorText(reason, t("Action failed."))); } finally { setBusy(false); }
  }
  return <div className="dsb-order-form">
    <input className="dsb-input" placeholder={t("Supplier order ID, e.g. M74560")} value={value} onChange={(event) => setValue(event.target.value)} maxLength={40} />
    <div className="dsb-actions">
      <button className="dsb-btn sm primary" type="button" disabled={busy || !value.trim()} onClick={() => resolve(value)}>{t("Record ID")}</button>
      <button className="dsb-btn sm" type="button" disabled={busy} onClick={() => resolve(null)}>{t("Not created")}</button>
    </div>
    {error ? <small style={{ color: "var(--dsb-bad)" }}>{error}</small> : null}
  </div>;
}
