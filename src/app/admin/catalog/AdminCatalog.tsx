"use client";
/* eslint-disable @next/next/no-img-element -- admin thumbnails of our own product images */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, EyeOff, Loader2, Pencil, RotateCcw, Search, Store, Trash2, X } from "lucide-react";
import { discountPercent } from "@/lib/pricing";
import { categoryLabel } from "@/lib/i18n/categories";
import { subcategoryLabel, type SubcategoryOption } from "@/lib/subcategories";
import { useI18n } from "@/components/I18nProvider";
import { Alert } from "@/components/AdminAlert";

export type CatalogRow = {
  id: string; name: string; slug: string; image: string | null; store: string | null; storeSlug: string | null;
  source: "dropbazar" | "dropshippingBd" | "resellapi" | "cj" | "vendor"; cost: number | null; costLabel: "Supplier cost" | "Vendor price";
  /** Dropshipping.com.bd (minimum = cost + 10%) and ResellAPI (minimum = above cost): suggested retail price and minimum selling price. */
  suggestedPrice?: number | null; minimumPrice?: number;
  storeId: string | null; categoryId: string; subcategoryId: string | null;
  /** Selling Price = what customers pay (Product.price). Original Price = Product.compareAt (null = no discount). */
  sellingPrice: number; originalPrice: number | null; price: number; stock: number; hasVariants: boolean;
  status: string; live: boolean; priceLocked: boolean;
};
/** owned = marketplace-owned store (the only kind that may hold supplier products). */
export type StoreOption = { id: string; name: string; cj: boolean; owned: boolean };
export type CategoryOption = { id: string; name: string; slug: string };
type Action = "unpublish" | "delete" | "restore" | "purge";
type Note = { tone: "ok" | "bad" | "warn"; text: React.ReactNode } | null;

const taka = (value: number | null) => (value === null ? "—" : `৳${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
const Spinner = () => <Loader2 size={15} className="dbz-spin" aria-hidden />;

async function post<T>(body: unknown): Promise<T> {
  const response = await fetch("/api/admin/catalog", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(payload?.error ?? `Request failed (${response.status}).`);
  return payload as T;
}

/** Profit for the price the customer pays (the selling price). Exported for tests. */
export function profitPreview(sellingPrice: number, cost: number | null) {
  const customerPrice = sellingPrice;
  if (cost === null || !Number.isFinite(customerPrice)) return { customerPrice, profit: null, margin: null };
  const profit = Math.round((customerPrice - cost) * 100) / 100;
  return { customerPrice, profit, margin: customerPrice > 0 ? Math.round((profit / customerPrice) * 1000) / 10 : null };
}

function Dialog({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: React.ReactNode; label: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return <dialog ref={ref} className="catalog-dialog" aria-label={label} onClose={onClose} onCancel={onClose}>{open ? children : null}</dialog>;
}

/** Searchable store dropdown: only existing stores can be chosen (no typing a new name). */
function StorePicker({ stores, value, onChange, cjOnly, ownedOnly = false }: { stores: StoreOption[]; value: string | null; onChange: (id: string) => void; cjOnly: boolean; ownedOnly?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const current = stores.find((store) => store.id === value);
  const list = stores.filter((store) => store.name.toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return <div className="store-picker" ref={ref}>
    <button type="button" className="dbz-input store-picker-toggle" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Store size={15} aria-hidden /><span>{current?.name ?? t("No store")}</span><ChevronDown size={15} aria-hidden />
    </button>
    {open ? <div className="store-picker-panel">
      <label className="store-picker-search"><Search size={15} aria-hidden /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("Search stores")} aria-label={t("Search stores")} onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }} /></label>
      <ul role="listbox" aria-label={t("Store Name")}>
        {list.map((store) => {
          const blocked = (cjOnly && !store.cj) || (ownedOnly && !store.owned);
          return <li key={store.id}><button type="button" role="option" aria-selected={store.id === value} disabled={blocked} className={store.id === value ? "is-selected" : undefined} onClick={() => { onChange(store.id); setOpen(false); setQuery(""); }}>
            <span>{store.name}</span>{store.id === value ? <Check size={14} aria-hidden /> : blocked ? <small>{cjOnly && !store.cj ? t("Not for CJ products") : t("Not for supplier products")}</small> : null}
          </button></li>;
        })}
        {!list.length ? <li className="store-picker-empty">{t("No store matches.")}</li> : null}
      </ul>
    </div> : null}
  </div>;
}

function EditDialog({ row, stores, isOwner, categories, subcategories, onClose, onSaved }: { row: CatalogRow; stores: StoreOption[]; isOwner: boolean; categories: CategoryOption[]; subcategories: SubcategoryOption[]; onClose: () => void; onSaved: (text: string) => void }) {
  const { t, locale } = useI18n();
  const [categoryId, setCategoryId] = useState(row.categoryId);
  const [subcategoryId, setSubcategoryId] = useState(row.subcategoryId ?? "");
  const subOptions = subcategories.filter((sub) => sub.categoryId === categoryId && (sub.isActive || sub.id === row.subcategoryId));
  const [name, setName] = useState(row.name);
  const [selling, setSelling] = useState(String(row.sellingPrice));
  const [original, setOriginal] = useState(row.originalPrice === null ? "" : String(row.originalPrice));
  const [stock, setStock] = useState(String(row.stock));
  const [storeId, setStoreId] = useState<string | null>(row.storeId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sellingValue = Number(selling);
  const originalValue = original.trim() ? Number(original) : null;
  const percent = discountPercent(originalValue, sellingValue);
  const preview = profitPreview(sellingValue, row.cost);
  const originalTooLow = originalValue !== null && originalValue < sellingValue;
  const storeChanged = isOwner && storeId !== null && storeId !== row.storeId;
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null);
    try {
      await post({ action: "edit", productId: row.id, name: name.trim(), sellingPrice: sellingValue, originalPrice: originalValue, categoryId, subcategoryId: subcategoryId || null, ...(row.hasVariants ? {} : { stock: Number(stock) }) });
      let moved = "";
      if (storeChanged && storeId) {
        const result = await post<{ storeName: string }>({ action: "move", productId: row.id, vendorId: storeId });
        moved = ` · ${t("Product successfully moved to {store}", { store: result.storeName })}`;
      }
      onSaved(`${t("Saved")}: ${name.trim()} — ${taka(preview.customerPrice)}${moved}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("Could not save."));
    } finally { setBusy(false); }
  }
  return <form className="catalog-dialog-body" onSubmit={save}>
    <h2>{t("Edit product")}</h2>
    <label className="dbz-field">{t("Product name")}<input className="dbz-input" value={name} onChange={(event) => setName(event.target.value)} minLength={3} maxLength={120} required /></label>
    <div className="dbz-fields">
      <label className="dbz-field">{t("Main Category")}<select className="dbz-input" value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setSubcategoryId(""); }}>{categories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category.slug, category.name, locale)}</option>)}</select></label>
      <label className="dbz-field">{t("Subcategory")}<select className="dbz-input" value={subcategoryId} onChange={(event) => setSubcategoryId(event.target.value)} disabled={!subOptions.length}><option value="">{subOptions.length ? t("No subcategory") : t("No subcategories in this category")}</option>{subOptions.map((sub) => <option key={sub.id} value={sub.id}>{subcategoryLabel(sub, locale)}</option>)}</select></label>
    </div>
    <div className="dbz-field">{t("Store Name")}
      {isOwner && stores.length ? <StorePicker stores={stores} value={storeId} onChange={setStoreId} cjOnly={row.source === "cj"} ownedOnly={row.source === "dropbazar" || row.source === "dropshippingBd" || row.source === "resellapi"} /> : <input className="dbz-input" value={row.store ?? "—"} readOnly aria-readonly="true" />}
      <small>{isOwner ? t("Moves only this product to the chosen store. Other products, the stores, orders, payouts and reviews do not change.") : t("Only the Master Admin can move a product to another store.")}</small>
    </div>
    <div className="dbz-fields">
      <label className="dbz-field">{t(row.costLabel)}<input className="dbz-input" value={row.cost === null ? "—" : String(row.cost)} readOnly aria-readonly="true" /><small>{t("Read only")}</small></label>
      {row.source === "dropshippingBd" || row.source === "resellapi" ? <label className="dbz-field">{t("Suggested selling price")}<input className="dbz-input" value={row.suggestedPrice == null ? "—" : String(row.suggestedPrice)} readOnly aria-readonly="true" /><small>{t("Read only")} · {t("Minimum")} {taka(row.minimumPrice ?? null)}</small></label> : null}
      <label className="dbz-field">{t("Original Price (Compare Price)")} (৳)<input className="dbz-input" type="number" min={1} step="0.01" value={original} onChange={(event) => setOriginal(event.target.value)} placeholder={t("Optional")} /><small>{t("Shown crossed out when it is higher than the selling price.")}</small></label>
      <label className="dbz-field">{t("Selling Price")} (৳)<input className="dbz-input" type="number" min={1} step="0.01" value={selling} onChange={(event) => setSelling(event.target.value)} required /><small>{t("Customers pay this price.")}</small></label>
      {!row.hasVariants ? <label className="dbz-field">{t("Stock")}<input className="dbz-input" type="number" min={0} max={100000} value={stock} onChange={(event) => setStock(event.target.value)} /></label> : null}
    </div>
    <div className="catalog-profit">
      <span>{t("Discount")}<b className={percent > 0 ? "catalog-discount" : undefined}>{percent > 0 ? `-${percent}%` : "—"}</b></span>
      <span>{t("Customer pays")}<b>{taka(Number.isFinite(preview.customerPrice) ? preview.customerPrice : null)}</b></span>
      <span className={preview.profit === null ? "" : preview.profit >= 0 ? "pos" : "neg"}>{t("Profit")}<b>{preview.profit === null ? "—" : taka(preview.profit)}</b></span>
      <span>{t("Margin")}<b>{preview.margin === null ? "—" : `${preview.margin}%`}</b></span>
    </div>
    {originalTooLow ? <Alert tone="warn">{t("The original price must be higher than the selling price (or leave it empty).")}</Alert> : null}
    {row.source === "dropshippingBd" && row.minimumPrice !== undefined && sellingValue > 0 && sellingValue < row.minimumPrice ? <Alert tone="warn">{t("The supplier requires at least {price} (supplier cost + 10%).", { price: taka(row.minimumPrice) })}</Alert> : null}
    {row.source === "resellapi" && row.minimumPrice !== undefined && sellingValue > 0 && sellingValue < row.minimumPrice ? <Alert tone="warn">{t("The selling price must be above the supplier cost (at least {price}).", { price: taka(row.minimumPrice) })}</Alert> : null}
    {preview.profit !== null && preview.profit < 0 ? <Alert tone="warn">{row.source === "dropbazar" ? t("Below the supplier cost: DropBazar will refuse orders at this price.") : t("This price is below the cost.")}</Alert> : null}
    {row.source !== "vendor" ? <small style={{ color: "var(--muted)" }}>{t("Saving locks this price, so the supplier price sync no longer changes it. Stock still syncs.")}</small> : null}
    {error ? <Alert tone="bad">{t(error)}</Alert> : null}
    <div className="dbz-actions" style={{ justifyContent: "flex-end" }}>
      <button className="dbz-btn" type="button" onClick={onClose} disabled={busy}><X size={15} aria-hidden />{t("Cancel")}</button>
      <button className="dbz-btn primary" type="submit" disabled={busy || !(sellingValue > 0) || originalTooLow}>{busy ? <Spinner /> : <Check size={15} aria-hidden />}{t("Save")}</button>
    </div>
  </form>;
}

function statusBadge(row: CatalogRow, t: (key: string) => string) {
  if (row.status === "DELETED") return <span className="dbz-badge bad">{t("Deleted")}</span>;
  if (row.live) return <span className="dbz-badge imported">{t("Live")}</span>;
  if (row.status === "HIDDEN") return <span className="dbz-badge warn">{t("Unpublished")}</span>;
  return <span className="dbz-badge">{t(row.status === "DRAFT" ? "Draft" : row.status === "SUSPENDED" ? "Suspended" : row.status === "SOLD" ? "Sold" : "Not live")}</span>;
}

export function AdminCatalogTable({ rows, view, isOwner, stores, categories, subcategories }: { rows: CatalogRow[]; view: string; isOwner: boolean; stores: StoreOption[]; categories: CategoryOption[]; subcategories: SubcategoryOption[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [editing, setEditing] = useState<CatalogRow | null>(null);
  const [confirming, setConfirming] = useState<{ action: Action; ids: string[] } | null>(null);
  const allSelected = rows.length > 0 && rows.every((row) => selected.includes(row.id));
  const trash = view === "trash";

  async function run(action: Action, ids: string[]) {
    setBusy(action); setNote(null); setConfirming(null);
    try {
      const result = await post<{ changed: number; skipped: Array<{ name: string; reason: string }> }>({ action, productIds: ids });
      const verb = { unpublish: t("unpublished"), delete: t("moved to Trash"), restore: t("restored"), purge: t("permanently deleted") }[action];
      setNote({ tone: result.skipped.length ? "warn" : "ok", text: <>{result.changed} {t("product(s)")} {verb}.{result.skipped.length ? <ul>{result.skipped.map((item) => <li key={item.name}>{item.name}: {item.reason}</li>)}</ul> : null}</> });
      setSelected([]);
      router.refresh();
    } catch (reason) {
      setNote({ tone: "bad", text: reason instanceof Error ? reason.message : t("Action failed.") });
    } finally { setBusy(null); }
  }
  const ask = (action: Action, ids: string[]) => (action === "delete" || action === "purge" ? setConfirming({ action, ids }) : void run(action, ids));

  if (!rows.length) return <p className="dbz-empty">{trash ? t("Trash is empty.") : t("No products found.")}</p>;
  return <div style={{ display: "grid", gap: 12 }}>
    <div className="dbz-listbar">
      <label><input className="dbz-check" type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? [] : rows.map((row) => row.id))} />{t("Select all")} <span className="dbz-badge info">{selected.length} {t("selected")}</span></label>
      <div className="dbz-actions">
        {trash ? <>
          <button className="dbz-btn primary" type="button" disabled={!selected.length || Boolean(busy)} onClick={() => ask("restore", selected)}>{busy === "restore" ? <Spinner /> : <RotateCcw size={15} aria-hidden />}{t("Restore")}</button>
          <button className="dbz-btn danger-solid" type="button" disabled={!selected.length || Boolean(busy)} onClick={() => ask("purge", selected)}>{busy === "purge" ? <Spinner /> : <Trash2 size={15} aria-hidden />}{t("Delete permanently")}</button>
        </> : <>
          <button className="dbz-btn" type="button" disabled={!selected.length || Boolean(busy)} onClick={() => ask("unpublish", selected)}>{busy === "unpublish" ? <Spinner /> : <EyeOff size={15} aria-hidden />}{t("Bulk Unpublish")}</button>
          <button className="dbz-btn" type="button" disabled={!selected.length || Boolean(busy)} onClick={() => ask("restore", selected)}>{busy === "restore" ? <Spinner /> : <RotateCcw size={15} aria-hidden />}{t("Republish")}</button>
          {isOwner ? <button className="dbz-btn danger-solid" type="button" disabled={!selected.length || Boolean(busy)} onClick={() => ask("delete", selected)}>{busy === "delete" ? <Spinner /> : <Trash2 size={15} aria-hidden />}{t("Bulk Delete")}</button> : null}
        </>}
      </div>
    </div>
    {note ? <Alert tone={note.tone}>{note.text}</Alert> : null}
    <div className="dbz-table-wrap">
      <table className="dbz-table">
        <thead><tr><th /><th>{t("Product")}</th><th>{t("Store")}</th><th>{t("Cost")}</th><th>{t("Price")}</th><th>{t("Profit")}</th><th>{t("Stock")}</th><th>{t("Status")}</th><th>{t("Actions")}</th></tr></thead>
        <tbody>{rows.map((row) => {
          const preview = profitPreview(row.sellingPrice, row.cost);
          const off = discountPercent(row.originalPrice, row.sellingPrice);
          return <tr key={row.id}>
            <td><input className="dbz-check" type="checkbox" aria-label={`${t("Select")} ${row.name}`} checked={selected.includes(row.id)} onChange={() => setSelected((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id])} /></td>
            <td><div className="catalog-product">{row.image ? <img className="catalog-thumb" src={row.image} alt="" loading="lazy" /> : <span className="catalog-thumb" />}<span>{row.live ? <a href={`/products/${row.slug}`} target="_blank" rel="noreferrer">{row.name}</a> : <strong>{row.name}</strong>}<br /><small>{row.source === "dropbazar" ? t("DropBazar BD") : row.source === "dropshippingBd" ? t("Dropshipping.com.bd") : row.source === "resellapi" ? t("ResellAPI") : row.source === "cj" ? t("CJ Dropshipping") : t("Vendor product")}{row.priceLocked ? ` · ${t("price locked")}` : ""}</small></span></div></td>
            <td>{row.store ?? "—"}</td>
            <td>{taka(row.cost)}<br /><small>{t(row.costLabel)}</small></td>
            <td className="catalog-price"><strong>{taka(row.price)}</strong>{off > 0 ? <><s>{taka(row.originalPrice)}</s> <span className="catalog-discount">-{off}%</span></> : null}</td>
            <td style={{ color: preview.profit === null ? undefined : preview.profit >= 0 ? "#15803d" : "#dc2626", fontWeight: 700 }}>{preview.profit === null ? "—" : taka(preview.profit)}</td>
            <td>{row.stock}</td>
            <td>{statusBadge(row, t)}</td>
            <td><div className="catalog-actions">
              {!trash ? <button className="dbz-btn sm primary" type="button" onClick={() => setEditing(row)}><Pencil size={13} aria-hidden />{t("Edit")}</button> : null}
              {trash || row.status === "HIDDEN" || row.status === "SUSPENDED"
                ? <button className="dbz-btn sm" type="button" disabled={Boolean(busy)} onClick={() => ask("restore", [row.id])}><RotateCcw size={13} aria-hidden />{trash ? t("Restore") : t("Republish")}</button>
                : <button className="dbz-btn sm" type="button" disabled={Boolean(busy)} onClick={() => ask("unpublish", [row.id])}><EyeOff size={13} aria-hidden />{t("Unpublish")}</button>}
              {isOwner ? <button className="dbz-btn sm danger" type="button" disabled={Boolean(busy)} onClick={() => ask(trash ? "purge" : "delete", [row.id])}><Trash2 size={13} aria-hidden />{trash ? t("Delete permanently") : t("Delete")}</button> : null}
            </div></td>
          </tr>;
        })}</tbody>
      </table>
    </div>

    <Dialog open={Boolean(editing)} onClose={() => setEditing(null)} label={t("Edit product")}>
      {editing ? <EditDialog row={editing} stores={stores} isOwner={isOwner} categories={categories} subcategories={subcategories} onClose={() => setEditing(null)} onSaved={(text) => { setEditing(null); setNote({ tone: "ok", text }); router.refresh(); }} /> : null}
    </Dialog>
    <Dialog open={Boolean(confirming)} onClose={() => setConfirming(null)} label={t("Confirm")}>
      {confirming ? <div className="catalog-dialog-body">
        <h2>{confirming.action === "purge" ? t("Delete permanently?") : t("Move to Trash?")}</h2>
        <p style={{ margin: 0 }}>{confirming.action === "purge"
          ? t("These products and their images will be erased. This cannot be undone. Products with orders are kept in Trash.")
          : t("The products disappear from the website straight away. You can restore them from Trash.")} ({confirming.ids.length})</p>
        <div className="dbz-actions" style={{ justifyContent: "flex-end" }}>
          <button className="dbz-btn" type="button" onClick={() => setConfirming(null)}><X size={15} aria-hidden />{t("Cancel")}</button>
          <button className="dbz-btn danger-solid" type="button" onClick={() => run(confirming.action, confirming.ids)}><Trash2 size={15} aria-hidden />{confirming.action === "purge" ? t("Delete permanently") : t("Delete")}</button>
        </div>
      </div> : null}
    </Dialog>
  </div>;
}
