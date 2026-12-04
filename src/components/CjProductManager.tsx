"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

type Scope = "stock" | "price" | "details";
const labels: Record<Scope, string> = { stock: "Sync Stock", price: "Sync Prices", details: "Sync Product Details" };

async function post<T>(url: string, method: string, body: unknown): Promise<T> {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(payload?.error ?? `Request failed (${response.status}).`);
  return payload as T;
}

/** Manual sync buttons. Repeats the time-boxed sync call until every product is processed. */
export function CjSyncControls({ productIds, count }: { productIds?: string[]; count: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState<Scope | null>(null);
  const [status, setStatus] = useState("");
  const [issues, setIssues] = useState<string[]>([]);

  async function run(scope: Scope) {
    setBusy(scope);
    setIssues([]);
    let cursor: string | null = null;
    let processed = 0, updated = 0, failed = 0;
    const problems: string[] = [];
    try {
      do {
        setStatus(`${labels[scope]}: ${processed} of ${count} checked…`);
        const result: { processed: number; updated: number; failed: number; nextCursor: string | null; results: Array<{ name: string; ok: boolean; error?: string; changes: string[] }> } =
          await post("/api/admin/cj/sync", "POST", { scope, cursor, ...(productIds?.length ? { productIds } : {}) });
        processed += result.processed; updated += result.updated; failed += result.failed;
        problems.push(...result.results.filter((row) => !row.ok).map((row) => `${row.name}: ${row.error}`));
        cursor = result.nextCursor;
      } while (cursor);
      setStatus(`${labels[scope]} finished: ${processed} checked, ${updated} updated, ${failed} failed.`);
      setIssues(problems.slice(0, 20));
      router.refresh();
    } catch (caught) {
      setStatus(caught instanceof Error ? caught.message : "Sync failed.");
    } finally {
      setBusy(null);
    }
  }

  return <div style={{ display: "grid", gap: 8 }}>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {(Object.keys(labels) as Scope[]).map((scope) => <button key={scope} type="button" className={scope === "stock" ? "button-primary" : "button-outline"} disabled={busy !== null || count === 0} onClick={() => run(scope)}>{busy === scope ? "Syncing…" : `${labels[scope]}${productIds ? "" : " (all)"}`}</button>)}
    </div>
    {status && <p role="status" style={{ margin: 0 }}>{status}</p>}
    {issues.length > 0 && <ul style={{ margin: 0 }}>{issues.map((issue) => <li key={issue} className="form-error">{issue}</li>)}</ul>}
  </div>;
}

/** Admin-only price control: fixed price (locked against price sync) or back to the markup rule. */
export function CjPriceEditor({ productId, price, locked }: { productId: string; price: number; locked: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [value, setValue] = useState(String(Math.round(price)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(body: unknown) {
    setBusy(true);
    setError("");
    try {
      await post(`/api/admin/cj/products/${encodeURIComponent(productId)}`, "PATCH", body);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }
  return <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
    <span aria-hidden="true">৳</span><input aria-label={t("Selling price (BDT)")} type="number" min="1" step="1" value={value} onChange={(event) => setValue(event.target.value)} style={{ width: 90 }} />
    <button type="button" className="button-outline" disabled={busy || Number(value) === price || !(Number(value) >= 1)} onClick={() => save({ price: Math.round(Number(value)) })}>{t("Set")}</button>
    {locked && <button type="button" className="button-outline" disabled={busy} onClick={() => save({ reset: true })} title={t("Back to CJ cost × markup, converted to BDT")}>{t("Use markup")}</button>}
    {locked && <small>{t("🔒 locked")}</small>}
    {error && <small className="form-error">{t(error)}</small>}
  </div>;
}
