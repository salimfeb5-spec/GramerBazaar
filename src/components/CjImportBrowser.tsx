"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/I18nProvider";

type Category = { id: string; name: string };
type SearchItem = { pid: string; name: string; sku: string; image: string | null; sellPrice: number | null; inventory: number | null; categoryName: string | null; hasVideo?: boolean; importedProductId: string | null };
type DeliveryOption = { tier: "EXPRESS" | "STANDARD" | "ECONOMY"; methodName: string; costUsd: number; costBdt: number; deliveryDaysMin: number; deliveryDaysMax: number; isDefault: boolean };
type Preview = {
  variantCount: number; importableVariants: number; usStock: number; imageCount: number;
  warehouses: Array<{ countryCode: string; name: string; total: number }>;
  sourceWarehouse: string | null;
  deliveryOptions: DeliveryOption[];
  bangladeshShipping: boolean;
  hasVideo: boolean;
  videoCount: number;
  preferenceScore: number;
  sellingPriceUsd: number | null;
  exchangeRate: number | null;
  productWeightGrams: number | null; packingWeightGrams: number | null;
  dimensionsMm: { length: number; width: number; height: number } | null;
  estimatedCost: { product: number; productBdt?: number; shipping: number; total: number } | null;
  sellingPrice: number | null; estimatedDelivery: { min: number | null; max: number | null } | null;
  importable: boolean; reason: string | null; suggestedCategoryId: string | null; cleanTitle: string | null;
};
type RowState = { preview?: Preview; previewError?: string; loading?: boolean; importing?: boolean; result?: string; ok?: boolean; productId?: string | null };

const money = (value: number | null | undefined) => (value === null || value === undefined ? "—" : `$${value.toFixed(2)}`);
const taka = (value: number | null | undefined) => (value === null || value === undefined ? "—" : `৳${Math.round(value).toLocaleString("en-US")}`);
const TIER: Record<DeliveryOption["tier"], string> = { EXPRESS: "🚀 Express", STANDARD: "📦 Standard", ECONOMY: "🌍 Economy" };
const WAREHOUSES = [["ALL", "All warehouses (default)"], ["CN", "China"], ["US", "USA"], ["GB", "United Kingdom"], ["DE", "Germany"]] as const;

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw Object.assign(new Error(body?.error ?? `Request failed (${response.status}).`), { body, status: response.status });
  return body as T;
}

export function CjImportBrowser({ categories }: { categories: Category[] }) {
  const { t } = useI18n();
  const [cjCategories, setCjCategories] = useState<Array<{ id: string; path: string }>>([]);
  const [items, setItems] = useState<SearchItem[]>([]);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState({ keyword: "", categoryId: "", warehouse: "ALL", minStock: "1", videoOnly: false, page: 1 });
  const [bestFirst, setBestFirst] = useState(true);
  const [total, setTotal] = useState<{ total: number; totalPages: number } | null>(null);
  const [targetCategory, setTargetCategory] = useState("auto");
  const [draft, setDraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bulkStatus, setBulkStatus] = useState("");
  const searchId = useRef(0);

  useEffect(() => {
    getJson<{ categories: Array<{ id: string; path: string }> }>("/api/admin/cj/catalog/categories").then((data) => setCjCategories(data.categories)).catch(() => undefined);
  }, []);

  const patchRow = (pid: string, patch: RowState) => setRows((current) => ({ ...current, [pid]: { ...current[pid], ...patch } }));

  // Load admin details for each result one by one (CJ allows ~1 request/second).
  async function loadPreviews(list: SearchItem[], id: number) {
    for (const item of list) {
      if (searchId.current !== id) return;
      patchRow(item.pid, { loading: true });
      try {
        const preview = await getJson<Preview>(`/api/admin/cj/catalog/${encodeURIComponent(item.pid)}`);
        patchRow(item.pid, { preview, loading: false });
      } catch (caught) {
        patchRow(item.pid, { previewError: caught instanceof Error ? caught.message : "Details unavailable.", loading: false });
      }
    }
  }

  async function search(event?: FormEvent, page = 1) {
    event?.preventDefault();
    setBusy(true);
    setError("");
    setSelected(new Set());
    const id = ++searchId.current;
    try {
      const params = new URLSearchParams({ keyword: query.keyword, warehouse: query.warehouse, minStock: query.minStock || "0", page: String(page), size: "20", ...(query.videoOnly ? { videoOnly: "1" } : {}) });
      if (query.categoryId) params.set("categoryId", query.categoryId);
      const data = await getJson<{ items: SearchItem[]; total: number; totalPages: number }>(`/api/admin/cj/catalog/search?${params}`);
      setQuery((current) => ({ ...current, page }));
      setItems(data.items);
      setTotal({ total: data.total, totalPages: data.totalPages });
      setRows({});
      void loadPreviews(data.items, id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Search failed.");
    } finally {
      setBusy(false);
    }
  }

  async function importOne(pid: string) {
    patchRow(pid, { importing: true, result: undefined });
    const row = rows[pid];
    const categoryId = targetCategory === "auto" ? row?.preview?.suggestedCategoryId ?? null : targetCategory;
    try {
      const result = await getJson<{ productId: string; name: string; price: number; priceUsd: number; variants: number; usStock: number; video: boolean; deliveryOptions: number }>("/api/admin/cj/import", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pid, categoryId, draft })
      });
      patchRow(pid, { importing: false, ok: true, productId: result.productId, result: `Imported at ${taka(result.price)} (${money(result.priceUsd)}) · ${result.variants} variant(s) · ${result.usStock} in stock · ${result.deliveryOptions} delivery option(s) · ${result.video ? "video" : "no video"}` });
      setItems((current) => current.map((item) => item.pid === pid ? { ...item, importedProductId: result.productId } : item));
      return true;
    } catch (caught) {
      const body = (caught as { body?: { productId?: string } }).body;
      patchRow(pid, { importing: false, ok: false, productId: body?.productId ?? null, result: caught instanceof Error ? caught.message : "Import failed." });
      return false;
    }
  }

  async function importSelected() {
    const pids = items.filter((item) => selected.has(item.pid) && !item.importedProductId).map((item) => item.pid);
    if (!pids.length) return;
    setBusy(true);
    let done = 0;
    let ok = 0;
    for (const pid of pids) {
      setBulkStatus(`Importing ${done + 1} of ${pids.length}…`);
      if (await importOne(pid)) ok += 1;
      done += 1;
    }
    setBulkStatus(`Bulk import finished: ${ok} imported, ${pids.length - ok} not imported (see each row).`);
    setSelected(new Set());
    setBusy(false);
  }

  const toggle = (pid: string) => setSelected((current) => { const next = new Set(current); if (next.has(pid)) next.delete(pid); else next.add(pid); return next; });

  return <div style={{ display: "grid", gap: 16 }}>
    <form className="form-card" style={{ width: "100%", margin: 0, display: "grid", gap: 12 }} onSubmit={(event) => search(event, 1)}>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
        <div className="form-field"><label htmlFor="cj-keyword">{t("Keyword")}</label><input id="cj-keyword" value={query.keyword} onChange={(event) => setQuery({ ...query, keyword: event.target.value })} placeholder={t("e.g. phone case")} /></div>
        <div className="form-field"><label htmlFor="cj-category">{t("CJ category")}</label>
          <select id="cj-category" value={query.categoryId} onChange={(event) => setQuery({ ...query, categoryId: event.target.value })}>
            <option value="">{t("All categories")}</option>
            {cjCategories.map((category) => <option key={category.id} value={category.id}>{category.path}</option>)}
          </select></div>
        <div className="form-field"><label htmlFor="cj-warehouse">{t("Warehouse")}</label>
          <select id="cj-warehouse" value={query.warehouse} onChange={(event) => setQuery({ ...query, warehouse: event.target.value })}>
            {WAREHOUSES.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
          </select></div>
        <div className="form-field"><label htmlFor="cj-min-stock">{t("Minimum inventory")}</label><input id="cj-min-stock" type="number" min="0" value={query.minStock} onChange={(event) => setQuery({ ...query, minStock: event.target.value })} /></div>
      </div>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={query.videoOnly} onChange={(event) => setQuery({ ...query, videoOnly: event.target.checked })} />{" "}{t("Only products with a video")}</label>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={bestFirst} onChange={(event) => setBestFirst(event.target.checked)} />{" "}{t("Best first (video, cheaper and faster delivery)")}</label>
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <button className="button-primary" disabled={busy}>{busy ? t("Working…") : t("Search CJ")}</button>
        <small>{t("Only products with at least one image, a delivery method to Bangladesh and a valid price can be imported.")}</small>
      </div>
    </form>

    {error && <p className="form-error" role="alert">{t(error)}</p>}

    {items.length > 0 && <section className="form-card" style={{ width: "100%", margin: 0 }}>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end", marginBottom: 12 }}>
        <div className="form-field" style={{ margin: 0 }}><label htmlFor="cj-target">{t("Import into category")}</label>
          <select id="cj-target" value={targetCategory} onChange={(event) => setTargetCategory(event.target.value)}>
            <option value="auto">{t("Auto (best match)")}</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select></div>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={draft} onChange={(event) => setDraft(event.target.checked)} />{" "}{t("Import as draft (hidden from customers)")}</label>
        <button type="button" className="button-primary" disabled={busy || !selected.size} onClick={importSelected}>{t("Import selected (")}{t.num(selected.size)})</button>
        {bulkStatus && <span role="status">{bulkStatus}</span>}
      </div>
      <p style={{ marginTop: 0 }}>{total ? `${t.num(total.total)} results · page ${query.page} of ${total.totalPages}` : null}</p>
      <div style={{ overflowX: "auto" }}>
        <table className="admin-payments-table">
          <thead><tr><th></th><th>{t("Image")}</th><th>{t("Product")}</th><th>{t("CJ product ID")}</th><th>{t("Variants")}</th><th>{t("Stock")}</th><th>{t("Warehouses")}</th><th>{t("Video")}</th><th>{t("Bangladesh delivery")}</th><th>{t("Weight")}</th><th>{t("Supplier cost (USD / BDT)")}</th><th>{t("Selling price")}</th><th>{t("Score")}</th><th>{t("Action")}</th></tr></thead>
          <tbody>
            {(bestFirst ? [...items].sort((a, b) => (rows[b.pid]?.preview?.preferenceScore ?? (b.hasVideo ? 1 : 0)) - (rows[a.pid]?.preview?.preferenceScore ?? (a.hasVideo ? 1 : 0))) : items).map((item) => {
              const row = rows[item.pid] ?? {};
              const p = row.preview;
              const canImport = !item.importedProductId && (p ? p.importable : false);
              return <tr key={item.pid}>
                <td><input type="checkbox" aria-label={`Select ${item.name}`} disabled={!canImport || busy} checked={selected.has(item.pid)} onChange={() => toggle(item.pid)} /></td>
                <td>{item.image ? <img src={item.image} alt="" width={64} height={64} referrerPolicy="no-referrer" loading="lazy" style={{ objectFit: "cover", borderRadius: 6 }} /> : "—"}</td>
                <td style={{ minWidth: 200 }}>{item.name}<br /><small>{item.categoryName ?? ""}</small>{p?.cleanTitle && p.cleanTitle !== item.name ? <><br /><small>{t("Store title:")}{" "}{p.cleanTitle}</small></> : null}</td>
                <td><code style={{ fontSize: 11 }}>{item.pid}</code></td>
                <td>{p ? `${p.importableVariants}/${p.variantCount}` : row.loading ? "…" : "—"}</td>
                <td>{p ? t.num(p.usStock) : row.loading ? "…" : "—"}</td>
                <td>{p ? p.warehouses.filter((w) => w.total > 0).map((w) => `${w.countryCode} ${w.total}`).join(", ") || t("none") : "—"}</td>
                <td>{p ? (p.hasVideo ? `${t("Yes")} (${p.videoCount})` : t("No")) : item.hasVideo ? t("Yes") : "—"}</td>
                <td style={{ minWidth: 220 }}>{p ? (p.deliveryOptions.length ? <>{p.deliveryOptions.map((option) => <div key={option.tier}>{TIER[option.tier]}: <strong>{taka(option.costBdt)}</strong> <small>({money(option.costUsd)} · {option.deliveryDaysMin}–{option.deliveryDaysMax} {t("days")} · {option.methodName})</small></div>)}<small>{t("from")} {p.sourceWarehouse}</small></> : <span className="form-error">{t("No delivery to Bangladesh")}</span>) : row.loading ? "…" : "—"}</td>
                <td>{p?.packingWeightGrams ?? p?.productWeightGrams ? `${Math.round((p.packingWeightGrams ?? p.productWeightGrams)!)} g` : "—"}</td>
                <td>{p?.estimatedCost ? <>{money(p.estimatedCost.product)}{p.estimatedCost.productBdt !== undefined ? <><br /><small>{taka(p.estimatedCost.productBdt)}</small></> : null}</> : "—"}</td>
                <td><strong>{taka(p?.sellingPrice)}</strong>{p?.sellingPriceUsd ? <><br /><small>{money(p.sellingPriceUsd)}{p.exchangeRate ? ` · ৳${p.exchangeRate}/$` : ""}</small></> : null}</td>
                <td>{p ? t.num(p.preferenceScore) : "—"}</td>
                <td style={{ minWidth: 150 }}>
                  {item.importedProductId
                    ? <Link href="/admin/cj/products">{t("Imported ✓")}</Link>
                    : <button type="button" className="button-outline" disabled={!canImport || busy || row.importing} onClick={() => importOne(item.pid)}>{row.importing ? t("Importing…") : t("Import")}</button>}
                  {p && !p.importable && !item.importedProductId && <><br /><small>{t.status(p.reason)}</small></>}
                  {row.previewError && <><br /><small className="form-error">{row.previewError}</small></>}
                  {row.result && <><br /><small role="status" style={{ color: row.ok ? "var(--success, #067647)" : "#b42318" }}>{row.result}</small></>}
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
      {total && total.totalPages > 1 && <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button type="button" className="button-outline" disabled={busy || query.page <= 1} onClick={() => search(undefined, query.page - 1)}>{t("← Previous")}</button>
        <button type="button" className="button-outline" disabled={busy || query.page >= total.totalPages} onClick={() => search(undefined, query.page + 1)}>{t("Next →")}</button>
      </div>}
    </section>}
  </div>;
}
