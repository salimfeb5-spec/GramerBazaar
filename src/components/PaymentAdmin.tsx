"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { Alert } from "@/components/AdminAlert";

type Tone = "ok" | "bad" | "warn" | "info";
type Note = { tone: Tone; text: React.ReactNode } | null;

async function post<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(payload?.error ?? `Request failed (${response.status}).`);
  return payload as T;
}
const Spinner = () => <Loader2 size={15} className="dbz-spin" aria-hidden />;
const taka = (value: number) => `৳${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const errorText = (error: unknown) => error instanceof Error ? error.message : "Something went wrong.";
const multiline = (text: string) => text.split("\n").map((line, index) => <div key={index}>{line}</div>);

type Line = { orderNumber: string; amountCollected: string; courierCharges: string; amountReceived: string };
const emptyLine: Line = { orderNumber: "", amountCollected: "", courierCharges: "", amountReceived: "" };

/** Step 1: record what the courier paid GramerBazaar. Nothing is marked paid yet. */
export function CodSettlementForm({ couriers, today, awaiting }: { couriers: readonly string[]; today: string; awaiting: Array<{ orderNumber: string; total: number }> }) {
  const { t } = useI18n();
  const router = useRouter();
  const [courier, setCourier] = useState(couriers[0] ?? "");
  const [otherCourier, setOtherCourier] = useState("");
  const [reference, setReference] = useState("");
  const [settledAt, setSettledAt] = useState(today);
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>([{ ...emptyLine }]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Note>(null);
  const expected = new Map(awaiting.map((order) => [order.orderNumber, order.total]));
  const update = (index: number, patch: Partial<Line>) => setLines((current) => current.map((line, i) => {
    if (i !== index) return line;
    const next = { ...line, ...patch };
    // Fill the COD amount for a known order and keep "received = collected − charges" in step.
    if (patch.orderNumber !== undefined && expected.has(patch.orderNumber.trim()) && !line.amountCollected) next.amountCollected = String(expected.get(patch.orderNumber.trim()));
    if (patch.amountCollected !== undefined || patch.courierCharges !== undefined || patch.orderNumber !== undefined) {
      const collected = Number(next.amountCollected); const charges = Number(next.courierCharges || 0);
      if (next.amountCollected && Number.isFinite(collected) && Number.isFinite(charges)) next.amountReceived = (Math.round((collected - charges) * 100) / 100).toFixed(2);
    }
    return next;
  }));
  const totals = lines.reduce((sum, line) => ({ collected: sum.collected + (Number(line.amountCollected) || 0), charges: sum.charges + (Number(line.courierCharges) || 0), received: sum.received + (Number(line.amountReceived) || 0) }), { collected: 0, charges: 0, received: 0 });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage(null);
    try {
      await post("/api/admin/cod-settlements", {
        action: "record", courier: courier === "Other" ? otherCourier.trim() : courier, reference, settledAt, note: note.trim() || null,
        lines: lines.map((line) => ({ orderNumber: line.orderNumber.trim(), amountCollected: Number(line.amountCollected), courierCharges: Number(line.courierCharges || 0), amountReceived: Number(line.amountReceived) }))
      });
      setMessage({ tone: "ok", text: t("Settlement recorded. Check it below, then confirm that GramerBazaar received the money.") });
      setReference(""); setNote(""); setLines([{ ...emptyLine }]);
      router.refresh();
    } catch (error) { setMessage({ tone: "bad", text: multiline(errorText(error)) }); } finally { setBusy(false); }
  }

  return <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
    <div className="dbz-fields">
      <label className="dbz-field">{t("Courier name")}
        <select className="dbz-select" value={courier} onChange={(event) => setCourier(event.target.value)}>{couriers.map((name) => <option key={name} value={name}>{t(name)}</option>)}</select>
      </label>
      {courier === "Other" ? <label className="dbz-field">{t("Courier")}<input className="dbz-input" value={otherCourier} onChange={(event) => setOtherCourier(event.target.value)} minLength={2} maxLength={60} required /></label> : null}
      <label className="dbz-field">{t("Settlement reference")}<input className="dbz-input" value={reference} onChange={(event) => setReference(event.target.value)} minLength={3} maxLength={80} required placeholder="INV-2026-0001" /><small>{t("The courier's payment / invoice reference. Each reference can be used once.")}</small></label>
      <label className="dbz-field">{t("Settlement date")}<input className="dbz-input" type="date" value={settledAt} max={today} onChange={(event) => setSettledAt(event.target.value)} required /></label>
    </div>
    <div className="dbz-table-wrap">
      <table className="dbz-table">
        <thead><tr><th>{t("Order number")}</th><th>{t("Amount collected")} (৳)</th><th>{t("Courier charges")} (৳)</th><th>{t("Amount received by GramerBazaar")} (৳)</th><th /></tr></thead>
        <tbody>{lines.map((line, index) => <tr key={index}>
          <td><input className="dbz-input" list="cod-awaiting" value={line.orderNumber} onChange={(event) => update(index, { orderNumber: event.target.value })} required aria-label={t("Order number")} /></td>
          <td><input className="dbz-input" inputMode="decimal" value={line.amountCollected} onChange={(event) => update(index, { amountCollected: event.target.value.replace(/[^\d.]/g, "") })} required aria-label={t("Amount collected")} />{expected.has(line.orderNumber.trim()) ? <small>{t("COD amount")} {taka(expected.get(line.orderNumber.trim())!)}</small> : null}</td>
          <td><input className="dbz-input" inputMode="decimal" value={line.courierCharges} onChange={(event) => update(index, { courierCharges: event.target.value.replace(/[^\d.]/g, "") })} placeholder="0" aria-label={t("Courier charges")} /></td>
          <td><input className="dbz-input" inputMode="decimal" value={line.amountReceived} onChange={(event) => update(index, { amountReceived: event.target.value.replace(/[^\d.]/g, "") })} required aria-label={t("Amount received by GramerBazaar")} /></td>
          <td>{lines.length > 1 ? <button className="dbz-btn sm icon" type="button" aria-label={t("Remove")} onClick={() => setLines((current) => current.filter((_, i) => i !== index))}><Trash2 size={14} aria-hidden /></button> : null}</td>
        </tr>)}</tbody>
        <tfoot><tr><td><strong>{t("Total")}</strong></td><td>{taka(totals.collected)}</td><td>{taka(totals.charges)}</td><td><strong>{taka(totals.received)}</strong></td><td /></tr></tfoot>
      </table>
      <datalist id="cod-awaiting">{awaiting.map((order) => <option key={order.orderNumber} value={order.orderNumber}>{taka(order.total)}</option>)}</datalist>
    </div>
    <div className="dbz-actions"><button className="dbz-btn" type="button" onClick={() => setLines((current) => [...current, { ...emptyLine }])} disabled={lines.length >= 200}><Plus size={15} aria-hidden />{t("Add order")}</button></div>
    <label className="dbz-field">{t("Note (optional)")}<input className="dbz-input" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} /></label>
    <small style={{ color: "var(--muted)" }}>{t("Courier charges are recorded as a GramerBazaar expense. They are not deducted from vendor earnings.")}</small>
    <div className="dbz-actions"><button className="dbz-btn primary" type="submit" disabled={busy}>{busy ? <Spinner /> : <Save size={15} aria-hidden />}{t("Record settlement")}</button></div>
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </form>;
}

/** Step 2 (Master Admin): confirm GramerBazaar received the money → orders PAID → held vendor payouts. */
export function CodSettlementActions({ settlementId, status, unaccounted, reference, received }: { settlementId: string; status: string; unaccounted: number; reference: string; received: number }) {
  const { t } = useI18n();
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "confirm" | "void">("idle");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Note>(null);
  async function run(body: Record<string, unknown>, done: (result: Record<string, unknown>) => string) {
    setBusy(true); setMessage(null);
    try { const result = await post<Record<string, unknown>>("/api/admin/cod-settlements", { settlementId, ...body }); setMessage({ tone: "ok", text: done(result) }); setMode("idle"); router.refresh(); }
    catch (error) { setMessage({ tone: "bad", text: multiline(errorText(error)) }); } finally { setBusy(false); }
  }
  if (status === "CONFIRMED") return unaccounted > 0 ? <div style={{ display: "grid", gap: 6 }}>
    <button className="dbz-btn sm" type="button" disabled={busy} onClick={() => run({ action: "reaccount" }, (r) => `${t("Accounting completed for")} ${String(r.accounted)}`)}>{busy ? <Spinner /> : <RotateCcw size={13} aria-hidden />}{t("Finish accounting")} ({unaccounted})</button>
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </div> : null;
  if (status !== "RECORDED") return null;
  return <div style={{ display: "grid", gap: 6, minWidth: 220 }}>
    {mode === "idle" ? <div className="dbz-actions">
      <button className="dbz-btn sm primary" type="button" onClick={() => setMode("confirm")}><Check size={13} aria-hidden />{t("Confirm funds received")}</button>
      <button className="dbz-btn sm" type="button" onClick={() => setMode("void")}><X size={13} aria-hidden />{t("Void")}</button>
    </div> : null}
    {mode === "confirm" ? <>
      <small>{t("Confirm that GramerBazaar's account actually received")} <strong>{taka(received)}</strong> ({reference}). {t("The orders will be marked Paid and vendor earnings will be held until the return window and payout hold end. This cannot be undone.")}</small>
      <div className="dbz-actions">
        <button className="dbz-btn sm danger" type="button" disabled={busy} onClick={() => run({ action: "confirm", confirm: true }, (r) => `${t("Confirmed")}: ${String(r.orders)} ${t("orders marked Paid")}${Array.isArray(r.failures) && r.failures.length ? ` · ${t("accounting to finish")}: ${r.failures.length}` : ""}`)}>{busy ? <Spinner /> : <Check size={13} aria-hidden />}{t("Yes, money received")}</button>
        <button className="dbz-btn sm" type="button" disabled={busy} onClick={() => setMode("idle")}>{t("Cancel")}</button>
      </div>
    </> : null}
    {mode === "void" ? <>
      <input className="dbz-input" value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t("Reason")} maxLength={300} />
      <div className="dbz-actions">
        <button className="dbz-btn sm danger" type="button" disabled={busy || reason.trim().length < 3} onClick={() => run({ action: "void", reason }, () => t("Settlement voided. Its orders can be settled again."))}>{busy ? <Spinner /> : <X size={13} aria-hidden />}{t("Void settlement")}</button>
        <button className="dbz-btn sm" type="button" disabled={busy} onClick={() => setMode("idle")}>{t("Cancel")}</button>
      </div>
    </> : null}
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </div>;
}

type GatewaySettings = { bkashMode: string; bkashMerchantNumber: string | null; bkashMerchantStatus: string; sslcommerzMode: string; sslcommerzMerchantStatus: string };

/** Master Admin: bKash / SSLCommerz merchant details and mode. Enabling is locked until the integrations exist. */
export function PaymentGatewayForm({ initial, statuses }: { initial: GatewaySettings; statuses: readonly string[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Note>(null);
  const dirty = JSON.stringify(value) !== JSON.stringify(initial);
  const label = (status: string) => ({ NOT_APPLIED: t("Not applied"), APPLIED: t("Applied — waiting for approval"), APPROVED: t("Approved"), REJECTED: t("Rejected") } as Record<string, string>)[status] ?? status;
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage(null);
    try { await post("/api/admin/payment-settings", { ...value, bkashMerchantNumber: value.bkashMerchantNumber?.trim() || null }); setMessage({ tone: "ok", text: t("Payment settings saved.") }); router.refresh(); }
    catch (error) { setMessage({ tone: "bad", text: errorText(error) }); } finally { setBusy(false); }
  }
  return <form onSubmit={save} style={{ display: "grid", gap: 14 }}>
    <h3 style={{ margin: 0 }}>bKash</h3>
    <div className="dbz-fields">
      <label className="dbz-field">{t("bKash Merchant Number")}<input className="dbz-input" inputMode="numeric" value={value.bkashMerchantNumber ?? ""} onChange={(event) => setValue({ ...value, bkashMerchantNumber: event.target.value })} placeholder="01XXXXXXXXX" maxLength={14} /></label>
      <label className="dbz-field">{t("Merchant Account Status")}<select className="dbz-select" value={value.bkashMerchantStatus} onChange={(event) => setValue({ ...value, bkashMerchantStatus: event.target.value })}>{statuses.map((status) => <option key={status} value={status}>{label(status)}</option>)}</select></label>
      <label className="dbz-field">{t("Mode")}<select className="dbz-select" value={value.bkashMode} onChange={(event) => setValue({ ...value, bkashMode: event.target.value })}><option value="SANDBOX">{t("Sandbox")}</option><option value="LIVE">{t("Live")}</option></select></label>
    </div>
    <h3 style={{ margin: 0 }}>SSLCommerz</h3>
    <div className="dbz-fields">
      <label className="dbz-field">{t("SSLCommerz Merchant Status")}<select className="dbz-select" value={value.sslcommerzMerchantStatus} onChange={(event) => setValue({ ...value, sslcommerzMerchantStatus: event.target.value })}>{statuses.map((status) => <option key={status} value={status}>{label(status)}</option>)}</select></label>
      <label className="dbz-field">{t("Mode")}<select className="dbz-select" value={value.sslcommerzMode} onChange={(event) => setValue({ ...value, sslcommerzMode: event.target.value })}><option value="SANDBOX">{t("Sandbox")}</option><option value="LIVE">{t("Live")}</option></select></label>
    </div>
    <Alert tone="info">{t("bKash and SSLCommerz stay disabled: their checkout, server-side payment verification, callbacks and refunds will be built and tested in sandbox after merchant approval. API keys and passwords are never entered here — add them as Vercel environment variables.")}</Alert>
    <div className="dbz-actions"><button className="dbz-btn primary" type="submit" disabled={busy || !dirty}>{busy ? <Spinner /> : <Save size={15} aria-hidden />}{t("Save settings")}</button></div>
    {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
  </form>;
}
