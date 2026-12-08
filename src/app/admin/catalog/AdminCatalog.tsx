"use client";
/* eslint-disable @next/next/no-img-element -- admin thumbnails of our own product images */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, EyeOff, Loader2, Pencil, RotateCcw, Trash2, X } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { Alert } from "@/components/AdminAlert";

export type CatalogRow = {
  id: string; name: string; slug: string; image: string | null; store: string | null; storeSlug: string | null;
  source: "dropbazar" | "cj" | "vendor"; cost: number | null; costLabel: "Supplier cost" | "Vendor price";
  sellingPrice: number; discountPrice: number | null; price: number; stock: number; hasVariants: boolean;
  status: string; live: boolean; priceLocked: boolean;
};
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

/** Profit for the price the customer pays (discount price when set). Exported for tests. */
export function profitPreview(sellingPrice: number, discountPrice: number | null, cost: number | null) {
  const customerPrice = discountPrice ?? sellingPrice;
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

function EditDialog({ row, onClose, onSaved }: { row: CatalogRow; onClose: () => void; onSaved: (text: string) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(row.name);
  const [selling, setSelling] = useState(String(row.sellingPrice));
  const [discount, setDiscount] = useState(row.discountPrice === null ? "" : String(row.discountPrice));
  const [stock, setStock] = useState(String(row.stock));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sellingValue = Number(selling);
  const discountValue = discount.trim() ? Number(discount) : null;
  const preview = profitPreview(sellingValue, discountValue, row.cost);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null);
    try {
      await post({ action: "edit", productId: row.id, name: name.trim(), sellingPrice: sellingValue, discountPrice: discountValue, ...(row.hasVariants ? {} : { stock: Number(stock) }) });
      onSaved(`${t("Saved")}: ${name.trim()} — ${taka(preview.customerPrice)}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("Could not save."));
    } finally { setBusy(false); }
  }
  return <form className="catalog-dialog-body" onSubmit={save}>
    <h2>{t("Edit product")}</h2>
    <label className="dbz-field">{t("Product name")}<input className="dbz-input" value={name} onChange={(event) => setName(event.target.value)} minLength={3} maxLength={120} required /></label>
    <div className="dbz-fields">
      <label className="dbz-field">{t(row.costLabel)}<input className="dbz-input" value={row.cost === null ? "—" : String(row.cost)} readOnly aria-readonly="true" /><small>{t("Read only")}</small></label>
      <label className="dbz-field">{t("Selling Price")} (৳)<input className="dbz-input" type="number" min={1} step="0.01" value={selling} onChange={(event) => setSelling(event.target.value)} required /></label>
      <label className="dbz-field">{t("Discount Price")} (৳)<input className="dbz-input" type="number" min={1} step="0.01" value={discount} onChange={(event) => setDiscount(event.target.value)} placeholder={t("Optional")} /><small>{t("Customers pay this; the selling price is shown crossed out.")}</small></label>
      {!row.hasVariants ? <label className="dbz-field">{t("Stock")}<input className="dbz-input" type="number" min={0} max={100000} value={stock} onChange={(event) => setStock(event.target.value)} /></label> : null}
    </div>
    <div className="catalog-profit">
      <span>{t("Customer pays")}<b>{taka(Number.isFinite(preview.customerPrice) ? preview.customerPrice : null)}</b></span>
      <span className={preview.profit === null ? "" : preview.profit >= 0 ? "pos" : "neg"}>{t("Profit")}<b>{preview.profit === null ? "—" : taka(preview.profit)}</b></span>
      <span>{t("Margin")}<b>{preview.margin === null ? "—" : `${preview.margin}%`}</b></span>
    </div>
    {preview.profit !== null && preview.profit < 0 ? <Alert tone="warn">{row.source === "dropbazar" ? t("Below the supplier cost: DropBazar will refuse orders at this price.") : t("This price is below the cost.")}</Alert> : null}
    {row.source !== "vendor" ? <small style={{ color: "var(--muted)" }}>{t("Saving locks this price, so the supplier price sync no longer changes it. Stock still syncs.")}</small> : null}
    {error ? <Alert tone="bad">{error}</Alert> : null}
    <div className="dbz-actions" style={{ justifyContent: "flex-end" }}>
      <button className="dbz-btn" type="button" onClick={onClose} disabled={busy}><X size={15} aria-hidden />{t("Cancel")}</button>
      <button className="dbz-btn primary" type="submit" disabled={busy || !(sellingValue > 0)}>{busy ? <Spinner /> : <Check size={15} aria-hidden />}{t("Save")}</button>
    </div>
  </form>;
}

function statusBadge(row: CatalogRow, t: (key: string) => string) {
  if (row.status === "DELETED") return <span className="dbz-badge bad">{t("Deleted")}</span>;
  if (row.live) return <span className="dbz-badge imported">{t("Live")}</span>;
  if (row.status === "HIDDEN") return <span className="dbz-badge warn">{t("Unpublished")}</span>;
  return <span className="dbz-badge">{t(row.status === "DRAFT" ? "Draft" : row.status === "SUSPENDED" ? "Suspended" : row.status === "SOLD" ? "Sold" : "Not live")}</span>;
}

export function AdminCatalogTable({ rows, view, isOwner }: { rows: CatalogRow[]; view: string; isOwner: boolean }) {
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
          const preview = profitPreview(row.sellingPrice, row.discountPrice, row.cost);
          return <tr key={row.id}>
            <td><input className="dbz-check" type="checkbox" aria-label={`${t("Select")} ${row.name}`} checked={selected.includes(row.id)} onChange={() => setSelected((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id])} /></td>
            <td><div className="catalog-product">{row.image ? <img className="catalog-thumb" src={row.image} alt="" loading="lazy" /> : <span className="catalog-thumb" />}<span>{row.live ? <a href={`/products/${row.slug}`} target="_blank" rel="noreferrer">{row.name}</a> : <strong>{row.name}</strong>}<br /><small>{row.source === "dropbazar" ? t("DropBazar BD") : row.source === "cj" ? t("CJ Dropshipping") : t("Vendor product")}{row.priceLocked ? ` · ${t("price locked")}` : ""}</small></span></div></td>
            <td>{row.store ?? "—"}</td>
            <td>{taka(row.cost)}<br /><small>{t(row.costLabel)}</small></td>
            <td className="catalog-price"><strong>{taka(row.price)}</strong>{row.discountPrice !== null ? <s>{taka(row.sellingPrice)}</s> : null}</td>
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
      {editing ? <EditDialog row={editing} onClose={() => setEditing(null)} onSaved={(text) => { setEditing(null); setNote({ tone: "ok", text }); router.refresh(); }} /> : null}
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
