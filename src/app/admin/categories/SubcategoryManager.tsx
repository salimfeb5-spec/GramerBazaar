"use client";

import { useState } from "react";
import { Check, Eye, EyeOff, Loader2, Plus, Trash2 } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { Alert } from "@/components/AdminAlert";
import { SUBCATEGORY_NAME_MAX } from "@/lib/subcategories";

export type ManagedSubcategory = { id: string; name: string; nameBn: string; slug: string; isActive: boolean; products: number };
type Saved = { id: string; name: string; nameBn: string | null; slug: string; isActive: boolean };

async function call(body: Record<string, unknown>) {
  const response = await fetch("/api/admin/subcategories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null) as { subcategory?: Saved; deleted?: boolean; error?: string } | null;
  if (!response.ok || !data) throw new Error(data?.error ?? "We could not save the subcategory. Please try again.");
  return data;
}

export function SubcategoryManager({ categoryId, initial }: { categoryId: string; initial: ManagedSubcategory[] }) {
  const { t } = useI18n();
  const [rows, setRows] = useState(initial.map((row) => ({ ...row, savedName: row.name, savedBn: row.nameBn })));
  const [name, setName] = useState("");
  const [nameBn, setNameBn] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const patch = (id: string, changes: Partial<(typeof rows)[number]>) => setRows((list) => list.map((row) => row.id === id ? { ...row, ...changes } : row));
  async function run(key: string, task: () => Promise<string>) {
    setBusy(key); setNote(null);
    try { setNote({ tone: "ok", text: await task() }); }
    catch (error) { setNote({ tone: "bad", text: t(error instanceof Error ? error.message : "We could not save the subcategory. Please try again.") }); }
    finally { setBusy(null); }
  }
  const add = (event: React.FormEvent) => { event.preventDefault(); void run("add", async () => {
    const { subcategory } = await call({ action: "create", categoryId, name, nameBn: nameBn || null });
    if (subcategory) setRows((list) => [...list, { id: subcategory.id, name: subcategory.name, nameBn: subcategory.nameBn ?? "", slug: subcategory.slug, isActive: subcategory.isActive, products: 0, savedName: subcategory.name, savedBn: subcategory.nameBn ?? "" }]);
    setName(""); setNameBn("");
    return t("Subcategory added.");
  }); };
  return <div className="subcat-list">
    {rows.length ? <ul>{rows.map((row) => {
      const dirty = row.name.trim() !== row.savedName || row.nameBn.trim() !== row.savedBn;
      return <li key={row.id} className={row.isActive ? undefined : "is-off"}>
        <input className="dbz-input" value={row.name} maxLength={SUBCATEGORY_NAME_MAX} onChange={(event) => patch(row.id, { name: event.target.value })} aria-label={t("English name")} />
        <input className="dbz-input" value={row.nameBn} maxLength={SUBCATEGORY_NAME_MAX} onChange={(event) => patch(row.id, { nameBn: event.target.value })} aria-label={t("Bengali name")} placeholder={t("Bengali name")} lang="bn" />
        <span className="subcat-count">{t.num(row.products)} {t("products")}{row.isActive ? "" : ` · ${t("Disabled")}`}</span>
        <div className="subcat-actions">
          <button type="button" className="dbz-btn primary" disabled={!dirty || busy !== null} onClick={() => void run(row.id, async () => {
            const { subcategory } = await call({ action: "update", id: row.id, name: row.name, nameBn: row.nameBn || null });
            if (subcategory) patch(row.id, { name: subcategory.name, nameBn: subcategory.nameBn ?? "", savedName: subcategory.name, savedBn: subcategory.nameBn ?? "", slug: subcategory.slug });
            return t("Saved.");
          })}>{busy === row.id ? <Loader2 size={14} className="dbz-spin" aria-hidden /> : <Check size={14} aria-hidden />}{t("Save")}</button>
          <button type="button" className="dbz-btn" disabled={busy !== null} onClick={() => void run(`${row.id}:toggle`, async () => {
            await call({ action: "update", id: row.id, isActive: !row.isActive });
            patch(row.id, { isActive: !row.isActive });
            return row.isActive ? t("Subcategory disabled: customers no longer see it.") : t("Subcategory enabled.");
          })}>{row.isActive ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}{row.isActive ? t("Disable") : t("Enable")}</button>
          <button type="button" className="dbz-btn danger" disabled={busy !== null || row.products > 0} title={row.products > 0 ? t("Only subcategories without products can be deleted. Disable it instead.") : undefined} onClick={() => {
            if (!window.confirm(t("Delete this subcategory? No products use it."))) return;
            void run(`${row.id}:delete`, async () => { await call({ action: "delete", id: row.id }); setRows((list) => list.filter((item) => item.id !== row.id)); return t("Subcategory deleted."); });
          }}><Trash2 size={14} aria-hidden />{t("Delete")}</button>
        </div>
      </li>;
    })}</ul> : <p className="subcat-empty">{t("No subcategories yet.")}</p>}
    <form className="subcat-add" onSubmit={add}>
      <input className="dbz-input" value={name} maxLength={SUBCATEGORY_NAME_MAX} onChange={(event) => setName(event.target.value)} placeholder={t("New subcategory (English)")} aria-label={t("New subcategory (English)")} required minLength={2} />
      <input className="dbz-input" value={nameBn} maxLength={SUBCATEGORY_NAME_MAX} onChange={(event) => setNameBn(event.target.value)} placeholder={t("Bengali name")} aria-label={t("Bengali name")} lang="bn" />
      <button className="dbz-btn primary" type="submit" disabled={busy !== null || name.trim().length < 2}>{busy === "add" ? <Loader2 size={14} className="dbz-spin" aria-hidden /> : <Plus size={14} aria-hidden />}{t("Add subcategory")}</button>
    </form>
    {note ? <Alert tone={note.tone}>{note.text}</Alert> : null}
  </div>;
}
