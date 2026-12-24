"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Plus } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { Alert } from "@/components/AdminAlert";
import { SUBCATEGORY_NAME_MAX } from "@/lib/subcategories";

async function call(body: Record<string, unknown>) {
  const response = await fetch("/api/admin/subcategories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) throw new Error(data?.error ?? "We could not save the category. Please try again.");
  return data;
}

/** Main category names: English (custom categories only) and Bengali. */
export function CategoryNameEditor({ id, name, nameBn, englishLocked }: { id: string; name: string; nameBn: string; englishLocked: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [en, setEn] = useState(name);
  const [bn, setBn] = useState(nameBn);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const dirty = en.trim() !== name || bn.trim() !== nameBn;
  return <form className="category-name-editor" onSubmit={(event) => { event.preventDefault(); setBusy(true); setNote(null);
    call({ action: "updateCategory", id, ...(englishLocked ? {} : { name: en }), nameBn: bn || null })
      .then(() => { setNote({ tone: "ok", text: t("Saved.") }); router.refresh(); })
      .catch((error: Error) => setNote({ tone: "bad", text: t(error.message) }))
      .finally(() => setBusy(false)); }}>
    <input className="dbz-input" value={en} onChange={(event) => setEn(event.target.value)} readOnly={englishLocked} aria-readonly={englishLocked} maxLength={SUBCATEGORY_NAME_MAX} aria-label={t("English name")} title={englishLocked ? t("The English name of a standard category cannot be changed. You can change its Bengali name.") : undefined} />
    <input className="dbz-input" value={bn} onChange={(event) => setBn(event.target.value)} maxLength={SUBCATEGORY_NAME_MAX} placeholder={t("Bengali name")} aria-label={t("Bengali name")} lang="bn" />
    <button className="dbz-btn" type="submit" disabled={busy || !dirty}>{busy ? <Loader2 size={14} className="dbz-spin" aria-hidden /> : <Check size={14} aria-hidden />}{t("Save")}</button>
    {note ? <Alert tone={note.tone}>{note.text}</Alert> : null}
  </form>;
}

/** Add a main category. */
export function NewCategoryForm() {
  const { t } = useI18n();
  const router = useRouter();
  const [name, setName] = useState("");
  const [nameBn, setNameBn] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  return <form className="subcat-add" onSubmit={(event) => { event.preventDefault(); setBusy(true); setNote(null);
    call({ action: "createCategory", name, nameBn: nameBn || null })
      .then(() => { setName(""); setNameBn(""); setNote({ tone: "ok", text: t("Main category added.") }); router.refresh(); })
      .catch((error: Error) => setNote({ tone: "bad", text: t(error.message) }))
      .finally(() => setBusy(false)); }}>
    <input className="dbz-input" value={name} onChange={(event) => setName(event.target.value)} placeholder={t("New main category (English)")} aria-label={t("New main category (English)")} required minLength={2} maxLength={SUBCATEGORY_NAME_MAX} />
    <input className="dbz-input" value={nameBn} onChange={(event) => setNameBn(event.target.value)} placeholder={t("Bengali name")} aria-label={t("Bengali name")} lang="bn" maxLength={SUBCATEGORY_NAME_MAX} />
    <button className="dbz-btn primary" type="submit" disabled={busy || name.trim().length < 2}>{busy ? <Loader2 size={14} className="dbz-spin" aria-hidden /> : <Plus size={14} aria-hidden />}{t("Add main category")}</button>
    {note ? <Alert tone={note.tone}>{note.text}</Alert> : null}
  </form>;
}
