"use client";
/* eslint-disable @next/next/no-img-element -- admin-only preview of remote supplier images */

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(payload?.error ?? `Request failed (${response.status}).`);
  return payload as T;
}

const taka = (value: number | null | undefined) => value === null || value === undefined ? "—" : `৳${value.toLocaleString("en-US")}`;
type Message = { text: string; error?: boolean } | null;
const Note = ({ message }: { message: Message }) => message ? <p className={message.error ? "form-error" : "form-success"} role={message.error ? "alert" : "status"}>{message.text}</p> : null;

/** Connection test: GET /wallet with the stored API token. */
export function DropbazarConnectionTest() {
  const { t } = useI18n();
  const [state, setState] = useState<{ busy: boolean; text?: string; error?: boolean }>({ busy: false });
  async function test() {
    setState({ busy: true });
    try {
      const result = await request<{ connected: boolean; wallet?: Record<string, unknown>; error?: string }>("/api/admin/dropbazar?view=status");
      if (!result.connected) return setState({ busy: false, text: result.error ?? t("Not connected."), error: true });
      const wallet = result.wallet ?? {};
      const balance = wallet.balance ?? wallet.available_balance ?? wallet.wallet_balance;
      setState({ busy: false, text: `${t("Connected to DropBazar BD.")}${balance !== undefined ? ` ${t("Wallet balance")}: ৳${String(balance)}` : ""}` });
    } catch (error) {
      setState({ busy: false, text: error instanceof Error ? error.message : t("Test failed."), error: true });
    }
  }
  return <div className="form-actions"><button className="button secondary" type="button" onClick={test} disabled={state.busy}>{state.busy ? t("Testing…") : t("Test connection")}</button>{state.text ? <Note message={{ text: state.text, error: state.error }} /> : null}</div>;
}

type Category = { id: number; name: string; children: Category[] };
const flatten = (list: Category[], depth = 0): Array<{ id: number; name: string; depth: number }> => list.flatMap((category) => [{ id: category.id, name: category.name, depth }, ...flatten(category.children ?? [], depth + 1)]);

function useCategories() {
  const [categories, setCategories] = useState<Array<{ id: number; name: string; depth: number }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    request<{ categories?: Category[]; error?: string; connected?: boolean }>("/api/admin/dropbazar?view=categories")
      .then((result) => { if (!live) return; if (result.categories) setCategories(flatten(result.categories)); else setError(result.error ?? "Could not load categories."); })
      .catch((reason: unknown) => { if (live) setError(reason instanceof Error ? reason.message : "Could not load categories."); });
    return () => { live = false; };
  }, []);
  return { categories, error };
}

export type DropbazarSettingsValue = { enabled: boolean; markupPercent: number; autoImportCategoryIds: number[]; autoImportPerRun: number; autoForwardOrders: boolean };

export function DropbazarSettingsForm({ initial }: { initial: DropbazarSettingsValue }) {
  const { t } = useI18n();
  const router = useRouter();
  const { categories, error } = useCategories();
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage(null);
    try {
      await request("/api/admin/dropbazar", { action: "settings", ...value });
      setMessage({ text: t("Settings saved.") });
      router.refresh();
    } catch (reason) {
      setMessage({ text: reason instanceof Error ? reason.message : t("Could not save."), error: true });
    } finally { setBusy(false); }
  }
  const toggleCategory = (id: number) => setValue((current) => ({ ...current, autoImportCategoryIds: current.autoImportCategoryIds.includes(id) ? current.autoImportCategoryIds.filter((entry) => entry !== id) : [...current.autoImportCategoryIds, id] }));
  return <form className="stack-form" onSubmit={save}>
    <label className="checkbox-row"><input type="checkbox" checked={value.enabled} onChange={(event) => setValue({ ...value, enabled: event.target.checked })} /> {t("Integration enabled")}</label>
    <label className="checkbox-row"><input type="checkbox" checked={value.autoForwardOrders} onChange={(event) => setValue({ ...value, autoForwardOrders: event.target.checked })} /> {t("Send cash-on-delivery orders to DropBazar automatically")}</label>
    <label>{t("Markup % (used when the supplier's suggested price is not above cost)")}<input type="number" min={0} max={300} value={value.markupPercent} onChange={(event) => setValue({ ...value, markupPercent: Number(event.target.value) })} /></label>
    <label>{t("New products imported automatically per daily run")}<input type="number" min={0} max={100} value={value.autoImportPerRun} onChange={(event) => setValue({ ...value, autoImportPerRun: Number(event.target.value) })} /></label>
    <fieldset>
      <legend>{t("Automatic import categories")}</legend>
      {error ? <p className="form-error">{error}</p> : !categories ? <p>{t("Loading categories…")}</p> : categories.length === 0 ? <p>{t("No categories returned.")}</p> :
        <div style={{ maxHeight: 260, overflow: "auto", border: "1px solid var(--line, #ddd)", padding: 8, borderRadius: 8 }}>
          {categories.map((category) => <label key={category.id} className="checkbox-row" style={{ paddingLeft: category.depth * 16 }}><input type="checkbox" checked={value.autoImportCategoryIds.includes(category.id)} onChange={() => toggleCategory(category.id)} /> {category.name}</label>)}
        </div>}
      <p className="field-hint">{t("Selected")}: {value.autoImportCategoryIds.length}. {t("Leave empty to import only by hand.")}</p>
    </fieldset>
    <div className="form-actions"><button className="button primary" type="submit" disabled={busy}>{busy ? t("Saving…") : t("Save settings")}</button></div>
    <Note message={message} />
  </form>;
}

export function DropbazarSyncButton() {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  async function run() {
    setBusy(true); setMessage(null);
    try {
      const result = await request<Record<string, unknown>>("/api/admin/dropbazar", { action: "sync" });
      setMessage({ text: result.ran === false ? String(result.reason) : `${t("Sync finished")}: ${JSON.stringify(result)}`, error: result.ran === false });
      router.refresh();
    } catch (reason) {
      setMessage({ text: reason instanceof Error ? reason.message : t("Sync failed."), error: true });
    } finally { setBusy(false); }
  }
  return <div className="form-actions"><button className="button secondary" type="button" onClick={run} disabled={busy}>{busy ? t("Running…") : t("Run sync now")}</button><Note message={message} /></div>;
}

export function DropbazarOrderActions({ id, canSend }: { id: string; canSend: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  async function act(action: "order-send" | "order-sync" | "order-dismiss") {
    setBusy(action); setMessage(null);
    try {
      const result = await request<{ status?: string; reason?: string; error?: string }>("/api/admin/dropbazar", { action, id });
      setMessage({ text: result.reason ?? result.status ?? t("Done.") , error: result.status === "NEEDS_ATTENTION" });
      router.refresh();
    } catch (reason) {
      setMessage({ text: reason instanceof Error ? reason.message : t("Action failed."), error: true });
    } finally { setBusy(null); }
  }
  return <div>
    {canSend ? <button className="button small" type="button" disabled={Boolean(busy)} onClick={() => act("order-send")}>{busy === "order-send" ? "…" : t("Send / retry")}</button> : <button className="button small secondary" type="button" disabled={Boolean(busy)} onClick={() => act("order-sync")}>{busy === "order-sync" ? "…" : t("Resync")}</button>}{" "}
    <button className="button small secondary" type="button" disabled={Boolean(busy)} onClick={() => act("order-dismiss")}>{t("Mark handled")}</button>
    <Note message={message} />
  </div>;
}

type BrowseItem = { id: number; title: string; image: string | null; cost: number; suggestedPrice: number | null; sellingPrice: number | null; inStock: boolean; variants: number; categories: string[]; problems: string[]; importedProductId: string | null };

export function DropbazarCatalogBrowser() {
  const { t } = useI18n();
  const { categories } = useCategories();
  const [categoryId, setCategoryId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: BrowseItem[]; lastPage: number | null; total: number | null } | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const load = useCallback(async (nextPage: number) => {
    setBusy(true); setMessage(null);
    try {
      const params = new URLSearchParams({ page: String(nextPage) });
      if (categoryId) params.set("categoryId", categoryId);
      if (search.trim()) params.set("search", search.trim());
      setData(await request(`/api/admin/dropbazar/products?${params}`));
      setPage(nextPage); setSelected([]);
    } catch (reason) {
      setMessage({ text: reason instanceof Error ? reason.message : t("Could not load products."), error: true });
    } finally { setBusy(false); }
  }, [categoryId, search, t]);
  async function importSelected() {
    setBusy(true); setMessage(null);
    try {
      const result = await request<{ results: Array<{ supplierId: number; ok: boolean; error?: string }> }>("/api/admin/dropbazar", { action: "import", supplierIds: selected.slice(0, 20) });
      const ok = result.results.filter((row) => row.ok).length;
      const failed = result.results.filter((row) => !row.ok).map((row) => `#${row.supplierId}: ${row.error}`);
      setMessage({ text: `${t("Imported")} ${ok}/${result.results.length}.${failed.length ? ` ${failed.join(" · ")}` : ""}`, error: failed.length > 0 && ok === 0 });
      await load(page);
    } catch (reason) {
      setMessage({ text: reason instanceof Error ? reason.message : t("Import failed."), error: true });
    } finally { setBusy(false); }
  }
  return <div>
    <form className="inline-form" onSubmit={(event) => { event.preventDefault(); void load(1); }} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}>
      <label>{t("Category")}<select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}><option value="">{t("All")}</option>{(categories ?? []).map((category) => <option key={category.id} value={category.id}>{"— ".repeat(category.depth)}{category.name}</option>)}</select></label>
      <label>{t("Search")}<input value={search} onChange={(event) => setSearch(event.target.value)} maxLength={100} /></label>
      <button className="button secondary" type="submit" disabled={busy}>{busy ? t("Loading…") : t("Show products")}</button>
      <button className="button primary" type="button" disabled={busy || !selected.length} onClick={importSelected}>{t("Import selected")} ({selected.length})</button>
    </form>
    <Note message={message} />
    {data ? <>
      <table className="admin-payments-table">
        <thead><tr><th /><th>{t("Product")}</th><th>{t("Supplier cost")}</th><th>{t("Suggested")}</th><th>{t("Our price")}</th><th>{t("Stock")}</th><th>{t("Status")}</th></tr></thead>
        <tbody>{data.items.map((item) => <tr key={item.id}>
          <td><input type="checkbox" aria-label={t("Select")} disabled={Boolean(item.importedProductId) || item.problems.length > 0} checked={selected.includes(item.id)} onChange={() => setSelected((current) => current.includes(item.id) ? current.filter((id) => id !== item.id) : current.length >= 20 ? current : [...current, item.id])} /></td>
          <td style={{ display: "flex", gap: 8, alignItems: "center" }}>{item.image ? <img src={item.image} alt="" width={48} height={48} style={{ objectFit: "cover", borderRadius: 6 }} /> : null}<span>{item.title}<br /><small>#{item.id}{item.variants ? ` · ${item.variants} ${t("variants")}` : ""}{item.categories.length ? ` · ${item.categories.join(", ")}` : ""}</small></span></td>
          <td>{taka(item.cost)}</td><td>{taka(item.suggestedPrice)}</td><td>{taka(item.sellingPrice)}</td><td>{item.inStock ? t("In stock") : t("Out of stock")}</td>
          <td>{item.importedProductId ? <a href={`/products/${item.importedProductId}`}>{t("Imported")}</a> : item.problems.length ? item.problems.join(", ") : t("Ready")}</td>
        </tr>)}</tbody>
      </table>
      <div className="form-actions">
        <button className="button secondary" type="button" disabled={busy || page <= 1} onClick={() => load(page - 1)}>{t("Previous")}</button>
        <span>{t("Page")} {page}{data.lastPage ? ` / ${data.lastPage}` : ""}{data.total !== null ? ` · ${data.total} ${t("products")}` : ""}</span>
        <button className="button secondary" type="button" disabled={busy || (data.lastPage !== null && page >= data.lastPage) || data.items.length === 0} onClick={() => load(page + 1)}>{t("Next")}</button>
      </div>
    </> : null}
  </div>;
}
