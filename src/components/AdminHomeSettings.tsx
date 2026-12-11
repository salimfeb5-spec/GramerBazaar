"use client";
/* eslint-disable @next/next/no-img-element -- small admin thumbnails of our own product images */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Search, X } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { Alert } from "@/components/AdminAlert";

async function send<T>(url: string, method: "PUT" | "GET", body?: unknown): Promise<T> {
  const response = await fetch(url, method === "GET" ? { cache: "no-store" } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(payload?.error ?? `Request failed (${response.status}).`);
  return payload as T;
}
const Spinner = () => <Loader2 size={16} className="dbz-spin" aria-hidden />;
type Note = { tone: "ok" | "bad"; text: string } | null;

/** Home Page Settings: YouTube video below the login / register area. */
export function HomeVideoSettings({ initialUrl, initialEnabled }: { initialUrl: string; initialEnabled: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [url, setUrl] = useState(initialUrl);
  const [enabled, setEnabled] = useState(initialEnabled);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setNote(null);
    try {
      await send("/api/admin/homepage/video", "PUT", { url: url.trim(), enabled });
      setNote({ tone: "ok", text: enabled ? t("Saved. The video is now shown below the login and register forms.") : t("Saved. The video section is hidden.") });
      router.refresh();
    } catch (error) {
      setNote({ tone: "bad", text: error instanceof Error ? error.message : t("Could not save.") });
    } finally { setBusy(false); }
  }
  return <form onSubmit={save} style={{ display: "grid", gap: 14 }}>
    <label className="dbz-field">{t("YouTube Video URL")}
      <input className="dbz-input" type="url" inputMode="url" placeholder="https://www.youtube.com/watch?v=…" value={url} onChange={(event) => setUrl(event.target.value)} maxLength={500} />
      <small>{t("Paste any YouTube link (watch, youtu.be, shorts or embed). It is shown below the login / register area.")}</small>
    </label>
    <label className="dbz-switch"><span><strong>{t("Enable video")}</strong><small>{t("Switch off to hide the whole video section.")}</small></span><input type="checkbox" role="switch" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /></label>
    <div className="dbz-actions"><button className="dbz-btn primary" type="submit" disabled={busy}>{busy ? <Spinner /> : <Check size={16} aria-hidden />}{t("Save")}</button></div>
    {note ? <Alert tone={note.tone}>{note.text}</Alert> : null}
  </form>;
}

export type SlotProduct = { id: string; name: string; price: number; image: string | null; store: string | null };

function FeaturedSlot({ index, initial }: { index: number; initial: SlotProduct | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SlotProduct[]>(initial ? [initial] : []);
  const [selectedId, setSelectedId] = useState(initial?.id ?? "");
  const [current, setCurrent] = useState<SlotProduct | null>(initial);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setLoading(true);
      try {
        const data = await send<{ products: SlotProduct[] }>(`/api/admin/homepage/featured?q=${encodeURIComponent(query.trim())}`, "GET");
        setResults((previous) => {
          const keep = current && !data.products.some((product) => product.id === current.id) ? [current] : [];
          return [...keep, ...data.products];
        });
      } catch { /* search errors show as an empty list */ } finally { setLoading(false); }
    }, 300);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps -- search only when the text changes

  async function save(productId: string | null) {
    setBusy(true); setNote(null);
    try {
      await send("/api/admin/homepage/featured", "PUT", { slot: index + 1, productId });
      const chosen = productId ? results.find((product) => product.id === productId) ?? null : null;
      setCurrent(chosen);
      if (!productId) setSelectedId("");
      setNote({ tone: "ok", text: productId ? t("Saved. It is on the homepage now.") : t("Slot cleared.") });
      router.refresh();
    } catch (error) {
      setNote({ tone: "bad", text: error instanceof Error ? error.message : t("Could not save.") });
    } finally { setBusy(false); }
  }

  return <article className="featured-slot">
    <div className="featured-slot-head">
      <strong>{t("Featured Slot")} {t.digits(String(index + 1))}</strong>
      {current ? <span className="dbz-badge imported">{t("In use")}</span> : <span className="dbz-badge">{t("Empty")}</span>}
    </div>
    <div className="featured-slot-current">
      {current?.image ? <img src={current.image} alt="" width={48} height={48} /> : <span className="featured-slot-placeholder" aria-hidden="true" />}
      <span>{current ? <><b>{current.name}</b><small>{current.store ?? ""} · ৳{current.price.toLocaleString("en-US")}</small></> : <small>{t("No product selected")}</small>}</span>
    </div>
    <div className="dbz-search"><Search size={16} aria-hidden /><input className="dbz-input" placeholder={t("Search products")} value={query} onChange={(event) => setQuery(event.target.value)} aria-label={`${t("Search products")} — ${t("Featured Slot")} ${index + 1}`} /></div>
    <select className="dbz-select" value={selectedId} onChange={(event) => setSelectedId(event.target.value)} aria-label={`${t("Product")} — ${t("Featured Slot")} ${index + 1}`}>
      <option value="">{loading ? t("Searching…") : results.length ? t("Choose a product") : t("No products found")}</option>
      {results.map((product) => <option key={product.id} value={product.id}>{product.name}{product.store ? ` — ${product.store}` : ""} (৳{product.price.toLocaleString("en-US")})</option>)}
    </select>
    <div className="dbz-actions">
      <button className="dbz-btn primary" type="button" disabled={busy || !selectedId || selectedId === current?.id} onClick={() => save(selectedId)}>{busy ? <Spinner /> : <Check size={16} aria-hidden />}{t("Save")}</button>
      {current ? <button className="dbz-btn" type="button" disabled={busy} onClick={() => save(null)}><X size={15} aria-hidden />{t("Clear")}</button> : null}
    </div>
    {note ? <Alert tone={note.tone}>{note.text}</Alert> : null}
  </article>;
}

/** Exactly 15 slots; each saves on its own and shows on the homepage Featured grid in slot order. */
export function FeaturedSlots({ slots }: { slots: Array<SlotProduct | null> }) {
  return <div className="featured-slots">{slots.map((product, index) => <FeaturedSlot key={index} index={index} initial={product} />)}</div>;
}
