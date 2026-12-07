"use client";
/* eslint-disable @next/next/no-img-element -- admin-only preview of remote supplier images */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, CheckCircle2, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, Info, Loader2, PlugZap, RefreshCw, Search, XCircle } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";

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

export function Alert({ tone, children }: { tone: Tone; children: ReactNode }) {
  const Icon = tone === "ok" ? CheckCircle2 : tone === "bad" ? XCircle : tone === "warn" ? AlertTriangle : Info;
  return <div className={`dbz-alert ${tone}`} role={tone === "bad" ? "alert" : "status"}><Icon size={18} aria-hidden /><div>{children}</div></div>;
}

const Spinner = () => <Loader2 size={16} className="dbz-spin" aria-hidden />;

/** Copy-to-clipboard for the webhook URL. */
export function DropbazarCopy({ value }: { value: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return <div className="dbz-code"><code>{value}</code>
    <button className="dbz-btn sm icon" type="button" aria-label={t("Copy")} title={t("Copy")} onClick={async () => { try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ } }}>
      {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
    </button>
  </div>;
}

/** Connection test (GET /wallet) and "Run sync now". */
export function DropbazarHealthActions() {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState<"test" | "sync" | null>(null);
  const [message, setMessage] = useState<Message>(null);
  async function test() {
    setBusy("test"); setMessage(null);
    try {
      const result = await request<{ connected: boolean; wallet?: Record<string, unknown>; error?: string }>("/api/admin/dropbazar?view=status");
      if (!result.connected) { setMessage({ tone: "bad", text: result.error ?? t("Not connected.") }); return; }
      const wallet = result.wallet ?? {};
      const balance = wallet.balance ?? wallet.available_balance ?? wallet.wallet_balance;
      setMessage({ tone: "ok", text: <>{t("Connected to DropBazar BD.")}{balance !== undefined ? <> {t("Wallet balance")}: <strong>৳{String(balance)}</strong></> : null}</> });
    } catch (error) {
      setMessage({ tone: "bad", text: errorText(error, t("Test failed.")) });
    } finally { setBusy(null); }
  }
  async function sync() {
    setBusy("sync"); setMessage(null);
    try {
      const result = await request<Record<string, unknown>>("/api/admin/dropbazar", { action: "sync" });
      if (result.ran === false) { setMessage({ tone: "warn", text: String(result.reason) }); return; }
      const part = (key: string) => (result[key] && typeof result[key] === "object" ? result[key] as Record<string, unknown> : {});
      const imported = Number(part("import").imported ?? 0), failed = Number(part("import").failed ?? 0);
      setMessage({ tone: failed && !imported ? "warn" : "ok", text: <>{t("Sync finished")}: {t("orders sent")} {String(part("orders").sent ?? 0)} · {t("statuses updated")} {String(part("status").synced ?? 0)} · {t("products refreshed")} {String(part("catalog").refreshed ?? 0)} · {t("new products imported")} {imported}{failed ? ` · ${t("failed")} ${failed}` : ""}</> });
      router.refresh();
    } catch (error) {
      setMessage({ tone: "bad", text: errorText(error, t("Sync failed.")) });
    } finally { setBusy(null); }
  }
  return <div style={{ display: "grid", gap: 12 }}>
    <div className="dbz-actions">
      <button className="dbz-btn" type="button" onClick={test} disabled={busy !== null}>{busy === "test" ? <Spinner /> : <PlugZap size={16} aria-hidden />}{busy === "test" ? t("Testing…") : t("Test connection")}</button>
      <button className="dbz-btn" type="button" onClick={sync} disabled={busy !== null}>{busy === "sync" ? <Spinner /> : <RefreshCw size={16} aria-hidden />}{busy === "sync" ? t("Running…") : t("Run sync now")}</button>
    </div>
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </div>;
}

type Category = { id: number; name: string; children: Category[] };
type FlatCategory = { id: number; name: string; depth: number };
const flatten = (list: Category[], depth = 0): FlatCategory[] => list.flatMap((category) => [{ id: category.id, name: category.name, depth }, ...flatten(category.children ?? [], depth + 1)]);

let categoryCache: Promise<FlatCategory[]> | null = null;
function loadCategories() {
  categoryCache ??= request<{ categories?: Category[]; error?: string }>("/api/admin/dropbazar?view=categories").then((result) => {
    if (!result.categories) throw new Error(result.error ?? "Could not load categories.");
    return flatten(result.categories);
  }).catch((error: unknown) => { categoryCache = null; throw error; });
  return categoryCache;
}

function useCategories() {
  const [categories, setCategories] = useState<FlatCategory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadCategories().then((list) => { if (live) setCategories(list); }).catch((reason: unknown) => { if (live) setError(errorText(reason, "Could not load categories.")); });
    return () => { live = false; };
  }, []);
  return { categories, error };
}

export type StoreOption = { id: string; name: string; kind: "marketplace" | "subadmin" | "vendor"; owner: string | null; products: number };

let storeCache: Promise<StoreOption[]> | null = null;
function useStores() {
  const [stores, setStores] = useState<StoreOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    storeCache ??= request<{ stores: StoreOption[] }>("/api/admin/dropbazar?view=stores").then((result) => result.stores).catch((reason: unknown) => { storeCache = null; throw reason; });
    storeCache.then((list) => { if (live) setStores(list); }).catch((reason: unknown) => { if (live) setError(errorText(reason, "Could not load stores.")); });
    return () => { live = false; };
  }, []);
  return { stores, error };
}

/** Store picker grouped by kind (marketplace, Sub-Admin stores, vendors). */
export function StoreSelect({ value, onChange, disabled, id }: { value: string; onChange: (value: string) => void; disabled?: boolean; id?: string }) {
  const { t } = useI18n();
  const { stores, error } = useStores();
  if (error) return <Alert tone="bad">{error}</Alert>;
  const group = (kind: StoreOption["kind"]) => (stores ?? []).filter((store) => store.kind === kind);
  const option = (store: StoreOption) => <option key={store.id} value={store.id}>{store.name}{store.owner && store.kind !== "marketplace" ? ` — ${store.owner}` : ""} ({store.products})</option>;
  return <select id={id} className="dbz-select" value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled || !stores}>
    {!stores ? <option value={value}>{t("Loading stores…")}</option> : <>
      {value && !stores.some((store) => store.id === value) ? <option value={value}>{t("Unavailable store")}</option> : null}
      {group("marketplace").length ? <optgroup label={t("Marketplace")}>{group("marketplace").map(option)}</optgroup> : null}
      {group("subadmin").length ? <optgroup label={t("Sub-Admin stores")}>{group("subadmin").map(option)}</optgroup> : null}
      {group("vendor").length ? <optgroup label={t("Vendor stores")}>{group("vendor").map(option)}</optgroup> : null}
    </>}
  </select>;
}

export type DropbazarSettingsValue = { enabled: boolean; markupPercent: number; autoImportCategoryIds: number[]; autoImportPerRun: number; autoForwardOrders: boolean; defaultVendorId: string | null };

function Switch({ checked, onChange, title, hint }: { checked: boolean; onChange: (value: boolean) => void; title: string; hint: string }) {
  return <label className="dbz-switch"><span><strong>{title}</strong><small>{hint}</small></span><input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} /></label>;
}

export function DropbazarSettingsForm({ initial }: { initial: DropbazarSettingsValue }) {
  const { t } = useI18n();
  const router = useRouter();
  const { categories, error } = useCategories();
  const [value, setValue] = useState(initial);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const dirty = JSON.stringify(value) !== JSON.stringify(initial);
  const visible = useMemo(() => (categories ?? []).filter((category) => !filter.trim() || category.name.toLowerCase().includes(filter.trim().toLowerCase())), [categories, filter]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage(null);
    try {
      await request("/api/admin/dropbazar", { action: "settings", ...value });
      setMessage({ tone: "ok", text: t("Settings saved.") });
      router.refresh();
    } catch (reason) {
      setMessage({ tone: "bad", text: errorText(reason, t("Could not save.")) });
    } finally { setBusy(false); }
  }
  const toggle = (id: number) => setValue((current) => ({ ...current, autoImportCategoryIds: current.autoImportCategoryIds.includes(id) ? current.autoImportCategoryIds.filter((entry) => entry !== id) : [...current.autoImportCategoryIds, id] }));
  return <form onSubmit={save} style={{ display: "grid", gap: 14 }}>
    <Switch checked={value.enabled} onChange={(enabled) => setValue({ ...value, enabled })} title={t("Integration enabled")} hint={t("Switch off to pause all DropBazar calls.")} />
    <Switch checked={value.autoForwardOrders} onChange={(autoForwardOrders) => setValue({ ...value, autoForwardOrders })} title={t("Send cash-on-delivery orders to DropBazar automatically")} hint={t("Otherwise send each order from the Orders list.")} />
    <label className="dbz-field">{t("Default store for imported products")}
      <StoreSelect value={value.defaultVendorId ?? ""} onChange={(defaultVendorId) => setValue({ ...value, defaultVendorId: defaultVendorId || null })} />
      <small>{t("Products are listed under this store (\"Sold by\") unless you pick another store when importing. Automatic imports use it too.")}</small>
    </label>
    <div className="dbz-fields">
      <label className="dbz-field">{t("Markup %")}<input className="dbz-input" type="number" min={0} max={300} value={value.markupPercent} onChange={(event) => setValue({ ...value, markupPercent: Number(event.target.value) })} /><small>{t("Used when the supplier's suggested price is not above cost.")}</small></label>
      <label className="dbz-field">{t("Automatic imports per daily run")}<input className="dbz-input" type="number" min={0} max={100} value={value.autoImportPerRun} onChange={(event) => setValue({ ...value, autoImportPerRun: Number(event.target.value) })} /><small>{t("0 turns automatic import off.")}</small></label>
    </div>
    <div className="dbz-field">
      <span>{t("Automatic import categories")} <span className="dbz-badge info">{value.autoImportCategoryIds.length} {t("selected")}</span></span>
      {error ? <Alert tone="bad">{error}</Alert> : !categories ? <div className="dbz-skeleton" style={{ minHeight: 120 }} /> : categories.length === 0 ? <p className="dbz-empty">{t("No categories returned.")}</p> : <>
        <div className="dbz-chips-tools">
          <div className="dbz-search"><Search size={16} aria-hidden /><input className="dbz-input" placeholder={t("Filter categories")} value={filter} onChange={(event) => setFilter(event.target.value)} /></div>
          <button className="dbz-btn sm" type="button" onClick={() => setValue({ ...value, autoImportCategoryIds: [...new Set([...value.autoImportCategoryIds, ...visible.map((category) => category.id)])] })}>{t("Select shown")}</button>
          <button className="dbz-btn sm" type="button" onClick={() => setValue({ ...value, autoImportCategoryIds: [] })}>{t("Clear")}</button>
        </div>
        <div className="dbz-chips">
          {visible.map((category) => {
            const on = value.autoImportCategoryIds.includes(category.id);
            return <label key={category.id} className={`dbz-chip${on ? " on" : ""}${category.depth ? " sub" : ""}`}><input type="checkbox" checked={on} onChange={() => toggle(category.id)} />{on ? <Check size={13} aria-hidden /> : null}{category.name}</label>;
          })}
        </div>
      </>}
      <small>{t("New in-stock products from these categories are imported and published by the daily sync. Leave empty to import only by hand.")}</small>
    </div>
    <div className="dbz-actions"><button className="dbz-btn primary" type="submit" disabled={busy || !dirty}>{busy ? <Spinner /> : <Check size={16} aria-hidden />}{busy ? t("Saving…") : t("Save settings")}</button>{dirty ? <span className="dbz-badge warn">{t("Unsaved changes")}</span> : null}</div>
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </form>;
}

export function DropbazarOrderActions({ id, canSend }: { id: string; canSend: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  async function act(action: "order-send" | "order-sync" | "order-dismiss") {
    setBusy(action); setMessage(null);
    try {
      const result = await request<{ status?: string; reason?: string }>("/api/admin/dropbazar", { action, id });
      setMessage({ tone: result.status === "NEEDS_ATTENTION" ? "warn" : "ok", text: result.reason ?? result.status ?? t("Done.") });
      router.refresh();
    } catch (reason) {
      setMessage({ tone: "bad", text: errorText(reason, t("Action failed.")) });
    } finally { setBusy(null); }
  }
  return <div style={{ display: "grid", gap: 6 }}>
    <div className="dbz-actions">
      {canSend
        ? <button className="dbz-btn sm primary" type="button" disabled={Boolean(busy)} onClick={() => act("order-send")}>{busy === "order-send" ? <Spinner /> : null}{t("Send / retry")}</button>
        : <button className="dbz-btn sm" type="button" disabled={Boolean(busy)} onClick={() => act("order-sync")}>{busy === "order-sync" ? <Spinner /> : <RefreshCw size={13} aria-hidden />}{t("Resync")}</button>}
      <button className="dbz-btn sm danger" type="button" disabled={Boolean(busy)} onClick={() => act("order-dismiss")}>{t("Mark handled")}</button>
    </div>
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </div>;
}

type BrowseItem = { id: number; title: string; image: string | null; cost: number; suggestedPrice: number | null; sellingPrice: number | null; inStock: boolean; variants: number; categories: string[]; problems: string[]; importedProductId: string | null };
type ImportResult = { supplierId: number; ok: boolean; productId?: string; created?: boolean; name?: string | null; error?: string };

const BATCH = 5;

export function DropbazarCatalogBrowser({ defaultStoreId }: { defaultStoreId: string }) {
  const { t } = useI18n();
  const [storeId, setStoreId] = useState(defaultStoreId);
  const router = useRouter();
  const { categories } = useCategories();
  const [categoryId, setCategoryId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: BrowseItem[]; lastPage: number | null; total: number | null } | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [catalogBusy, setCatalogBusy] = useState<"sync" | "prices" | null>(null);

  const load = useCallback(async (nextPage: number, keepMessage = false) => {
    setLoading(true);
    if (!keepMessage) setMessage(null);
    try {
      const params = new URLSearchParams({ page: String(nextPage) });
      if (categoryId) params.set("categoryId", categoryId);
      if (search.trim()) params.set("search", search.trim());
      setData(await request(`/api/admin/dropbazar/products?${params}`));
      setPage(nextPage); setSelected([]);
    } catch (reason) {
      setMessage({ tone: "bad", text: errorText(reason, t("Could not load products.")) });
    } finally { setLoading(false); }
  }, [categoryId, search, t]);

  useEffect(() => { void load(1); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- first page once on open

  const importable = (data?.items ?? []).filter((item) => !item.importedProductId && item.problems.length === 0);
  const allSelected = importable.length > 0 && importable.every((item) => selected.includes(item.id));
  const toggle = (id: number) => setSelected((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);

  async function importSelected() {
    const ids = [...selected];
    if (!ids.length) return;
    setMessage(null);
    setProgress({ done: 0, total: ids.length });
    const results: ImportResult[] = [];
    try {
      for (let index = 0; index < ids.length; index += BATCH) {
        const batch = ids.slice(index, index + BATCH);
        const response = await request<{ results: ImportResult[] }>("/api/admin/dropbazar", { action: "import", supplierIds: batch, vendorId: storeId || null });
        results.push(...response.results);
        setProgress({ done: Math.min(ids.length, index + batch.length), total: ids.length });
      }
    } catch (reason) {
      results.push(...ids.filter((id) => !results.some((row) => row.supplierId === id)).map((id) => ({ supplierId: id, ok: false, error: errorText(reason, "Import failed.") })));
    }
    const ok = results.filter((row) => row.ok);
    const failed = results.filter((row) => !row.ok);
    setMessage({
      tone: failed.length ? (ok.length ? "warn" : "bad") : "ok",
      text: <>
        {ok.length ? <><strong>{ok.length} {t("product(s) imported and published.")}</strong> {t("They are live on GramerBazaar.com now.")}</> : <strong>{t("No products were imported.")}</strong>}
        {ok.length ? <ul>{ok.slice(0, 8).map((row) => <li key={row.supplierId}><a href={`/products/${row.productId}`} target="_blank" rel="noreferrer">{row.name ?? `#${row.supplierId}`}</a></li>)}{ok.length > 8 ? <li>+{ok.length - 8}</li> : null}</ul> : null}
        {failed.length ? <ul>{failed.map((row) => <li key={row.supplierId}>#{row.supplierId}: {row.error}</li>)}</ul> : null}
      </>
    });
    setProgress(null);
    // Mark imported cards right away (the reload below confirms them from the database).
    const importedIds = new Map(ok.map((row) => [row.supplierId, row.productId ?? null]));
    setData((current) => current ? { ...current, items: current.items.map((item) => importedIds.has(item.id) ? { ...item, importedProductId: importedIds.get(item.id) ?? item.importedProductId ?? "imported" } : item) } : current);
    setSelected((current) => current.filter((id) => !importedIds.has(id)));
    router.refresh();
    await load(page, true);
  }

  async function runCatalog(kind: "sync" | "prices") {
    setCatalogBusy(kind); setMessage(null);
    try {
      const result = await request<Record<string, unknown>>("/api/admin/dropbazar", { action: "sync", parts: kind === "sync" ? ["catalog", "import"] : ["catalog"] });
      if (result.ran === false) { setMessage({ tone: "warn", text: String(result.reason) }); return; }
      const part = (key: string) => (result[key] && typeof result[key] === "object" ? result[key] as Record<string, unknown> : {});
      const failures = [part("catalog").error, part("import").error, part("import").stopped].filter(Boolean).map(String);
      setMessage({
        tone: failures.length ? "warn" : "ok",
        text: <>{kind === "sync" ? t("Products synced.") : t("Prices refreshed.")} {t("products refreshed")}: {String(part("catalog").refreshed ?? 0)}{kind === "sync" ? <> · {t("new products imported")}: {String(part("import").imported ?? 0)}{part("import").failed ? ` · ${t("failed")} ${String(part("import").failed)}` : ""}</> : null}{failures.length ? <ul>{failures.map((line) => <li key={line}>{line}</li>)}</ul> : null}</>
      });
      router.refresh();
      await load(page, true);
    } catch (reason) {
      setMessage({ tone: "bad", text: errorText(reason, t("Sync failed.")) });
    } finally { setCatalogBusy(null); }
  }

  const busy = loading || progress !== null || catalogBusy !== null;
  return <div>
    <form className="dbz-toolbar" onSubmit={(event) => { event.preventDefault(); void load(1); }}>
      <label className="dbz-field">{t("Category")}
        <select className="dbz-select" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
          <option value="">{t("All categories")}</option>
          {(categories ?? []).map((category) => <option key={category.id} value={category.id}>{"  ".repeat(category.depth)}{category.name}</option>)}
        </select>
      </label>
      <label className="dbz-field">{t("Search")}
        <span className="dbz-search"><Search size={16} aria-hidden /><input className="dbz-input" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={100} placeholder={t("Product name")} /></span>
      </label>
      <button className="dbz-btn primary" type="submit" disabled={busy}>{loading ? <Spinner /> : <Search size={16} aria-hidden />}{t("Show products")}</button>
    </form>
    <label className="dbz-field" style={{ marginBottom: 14, maxWidth: 520 }}>{t("Import into store")}
      <StoreSelect value={storeId} onChange={setStoreId} disabled={busy} />
      <small>{t("Shown to customers as \"Sold by\". Change the default in Settings.")}</small>
    </label>
    <div className="dbz-actions" style={{ marginBottom: 14 }}>
      <button className="dbz-btn primary" type="button" disabled={busy} onClick={() => runCatalog("sync")}>{catalogBusy === "sync" ? <Spinner /> : <RefreshCw size={16} aria-hidden />}{t("Sync Products")}</button>
      <button className="dbz-btn primary" type="button" disabled={busy} onClick={() => runCatalog("prices")}>{catalogBusy === "prices" ? <Spinner /> : <RefreshCw size={16} aria-hidden />}{t("Refresh Prices")}</button>
    </div>

    {message ? <div style={{ marginBottom: 14 }}><Alert tone={message.tone}>{message.text}</Alert></div> : null}

    {loading && !data ? <div className="dbz-products">{Array.from({ length: 8 }, (_, index) => <div key={index} className="dbz-skeleton" />)}</div> : null}

    {data ? (data.items.length === 0 ? <p className="dbz-empty">{t("No products found.")}</p> : <>
      <div className="dbz-listbar">
        <label><input className="dbz-check" type="checkbox" checked={allSelected} disabled={!importable.length || busy} onChange={() => setSelected(allSelected ? [] : importable.map((item) => item.id))} />{t("Select all")} <span className="dbz-badge info">{selected.length} {t("selected")}</span></label>
        <button className="dbz-btn primary" type="button" disabled={busy || !selected.length} onClick={importSelected}>{progress ? <Spinner /> : <Download size={16} aria-hidden />}{t("Import Selected")} ({selected.length})</button>
      </div>
      <div className="dbz-products" aria-busy={loading}>
        {data.items.map((item) => {
          const imported = Boolean(item.importedProductId);
          const blocked = item.problems.length > 0;
          const isSelected = selected.includes(item.id);
          return <article key={item.id} className={`dbz-product${isSelected ? " selected" : ""}${imported ? " imported" : ""}`}>
            <div className="dbz-product-media">
              {item.image ? <img src={item.image} alt="" loading="lazy" /> : null}
              <input className="dbz-check" type="checkbox" aria-label={`${t("Select")} ${item.title}`} disabled={imported || blocked || busy} checked={isSelected} onChange={() => toggle(item.id)} />
              {imported ? <span className="dbz-badge imported">{t("Imported")}</span> : blocked ? <span className="dbz-badge bad">{t("Not importable")}</span> : <span className="dbz-badge info">{t("Ready")}</span>}
            </div>
            <div className="dbz-product-body">
              <h3 className="dbz-product-title" title={item.title}>{item.title}</h3>
              <div className="dbz-product-meta">#{item.id}{item.variants ? ` · ${item.variants} ${t("variants")}` : ""}{item.categories.length ? ` · ${item.categories.join(", ")}` : ""}</div>
              <div className="dbz-prices">
                <span>{t("Cost")}<b>{taka(item.cost)}</b></span>
                <span>{t("Suggested")}<b>{taka(item.suggestedPrice)}</b></span>
                <span className="ours">{t("Our price")}<b>{taka(item.sellingPrice)}</b></span>
              </div>
              {blocked ? <small className="dbz-product-meta">{item.problems.join(", ")}</small> : null}
            </div>
            <div className="dbz-product-foot">
              <span className={`dbz-badge ${item.inStock ? "ok" : "warn"}`}>{item.inStock ? t("In stock") : t("Out of stock")}</span>
              {imported && item.importedProductId !== "imported" ? <a className="dbz-btn sm primary" href={`/products/${item.importedProductId}`} target="_blank" rel="noreferrer"><ExternalLink size={13} aria-hidden />{t("View Product")}</a> : null}
            </div>
          </article>;
        })}
      </div>
      <div className="dbz-pager">
        <button className="dbz-btn primary" type="button" disabled={busy || page <= 1} onClick={() => load(page - 1)}><ChevronLeft size={15} aria-hidden />{t("Previous Page")}</button>
        <span>{t("Page")} {page}{data.lastPage ? ` / ${data.lastPage}` : ""}{data.total !== null ? ` · ${data.total} ${t("products")}` : ""}</span>
        <button className="dbz-btn primary" type="button" disabled={busy || (data.lastPage !== null && page >= data.lastPage)} onClick={() => load(page + 1)}>{t("Next Page")}<ChevronRight size={15} aria-hidden /></button>
      </div>
      <div className="dbz-selectbar">
        <label><input className="dbz-check" type="checkbox" checked={allSelected} disabled={!importable.length || busy} onChange={() => setSelected(allSelected ? [] : importable.map((item) => item.id))} />{t("Select all on this page")} <span className="dbz-badge info">{selected.length} {t("selected")}</span></label>
        {progress ? <div style={{ flex: "1 1 200px", display: "grid", gap: 4 }}><small>{t("Importing")} {progress.done}/{progress.total}…</small><div className="dbz-progress"><span style={{ width: `${(progress.done / progress.total) * 100}%` }} /></div></div> : null}
        <button className="dbz-btn primary" type="button" disabled={busy || !selected.length} onClick={importSelected}>{progress ? <Spinner /> : <Download size={16} aria-hidden />}{t("Import Selected")} ({selected.length})</button>
      </div>
    </>) : null}
  </div>;
}

export type ImportedProductRow = { id: string; name: string; storeId: string | null; storeName: string | null; price: number; live: boolean; supplierId: number };

/** Imported products with their store, and moving selected ones to another store. */
export function DropbazarImportedProducts({ rows }: { rows: ImportedProductRow[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [storeId, setStoreId] = useState("");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const visible = rows.filter((row) => !filter.trim() || `${row.name} ${row.storeName ?? ""}`.toLowerCase().includes(filter.trim().toLowerCase()));
  const allSelected = visible.length > 0 && visible.every((row) => selected.includes(row.id));
  async function move() {
    setBusy(true); setMessage(null);
    try {
      const result = await request<{ moved: number; store: string }>("/api/admin/dropbazar", { action: "reassign", productIds: selected, vendorId: storeId });
      setMessage({ tone: "ok", text: <>{result.moved} {t("product(s) moved to")} <strong>{result.store}</strong>.</> });
      setSelected([]);
      router.refresh();
    } catch (reason) {
      setMessage({ tone: "bad", text: errorText(reason, t("Could not move the products.")) });
    } finally { setBusy(false); }
  }
  if (!rows.length) return <p className="dbz-empty">{t("No imported products yet.")}</p>;
  return <div style={{ display: "grid", gap: 12 }}>
    <div className="dbz-listbar">
      <label><input className="dbz-check" type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? [] : visible.map((row) => row.id))} />{t("Select all")} <span className="dbz-badge info">{selected.length} {t("selected")}</span></label>
      <div className="dbz-actions" style={{ flex: "1 1 420px", justifyContent: "flex-end" }}>
        <div style={{ flex: "1 1 240px", maxWidth: 360 }}><StoreSelect value={storeId} onChange={setStoreId} disabled={busy} /></div>
        <button className="dbz-btn primary" type="button" disabled={busy || !selected.length || !storeId} onClick={move}>{busy ? <Spinner /> : null}{t("Move to store")}</button>
      </div>
    </div>
    <div className="dbz-search" style={{ maxWidth: 360 }}><Search size={16} aria-hidden /><input className="dbz-input" placeholder={t("Filter by product or store")} value={filter} onChange={(event) => setFilter(event.target.value)} /></div>
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
    <div className="dbz-table-wrap">
      <table className="dbz-table">
        <thead><tr><th /><th>{t("Product")}</th><th>{t("Sold by")}</th><th>{t("Price")}</th><th>{t("Status")}</th><th /></tr></thead>
        <tbody>{visible.map((row) => <tr key={row.id}>
          <td><input className="dbz-check" type="checkbox" aria-label={`${t("Select")} ${row.name}`} checked={selected.includes(row.id)} onChange={() => setSelected((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id])} /></td>
          <td><strong>{row.name}</strong><br /><small>#{row.supplierId}</small></td>
          <td>{row.storeName ?? "—"}</td>
          <td>{taka(row.price)}</td>
          <td><span className={`dbz-badge ${row.live ? "imported" : "warn"}`}>{row.live ? t("Live") : t("Hidden")}</span></td>
          <td><a className="dbz-btn sm primary" href={`/products/${row.id}`} target="_blank" rel="noreferrer"><ExternalLink size={13} aria-hidden />{t("View Product")}</a></td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}
