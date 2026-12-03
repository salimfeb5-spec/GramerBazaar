"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

async function post<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(payload?.error ?? `Request failed (${response.status}).`);
  return payload as T;
}

const usd = (value: number) => `$${value.toFixed(2)}`;

export type CjOrderActionRow = {
  id: string;
  status: string;
  orderNumber: string;
  cjOrderId: string | null;
  cjCost: number | null;
  customerAmount: number;
  isSandbox: boolean;
};

/** Approve / Pay CJ Order / Cancel / Resync / Retry for one CJ order. Pay needs an explicit confirmation of the amount. */
export function CjOrderActions({ row }: { row: CjOrderActionRow }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [confirmPay, setConfirmPay] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [allowLoss, setAllowLoss] = useState(false);
  const loss = row.cjCost !== null && row.cjCost > row.customerAmount;

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    setMessage(null);
    try {
      await post(`/api/admin/cj/orders/${row.id}`, { action, ...extra });
      setMessage({ text: action === "pay" ? "Paid. CJ will ship from its USA warehouse." : action === "approve" ? "Approved. You can now pay." : action === "cancel" ? "Cancelled." : action === "retry" ? "Queued for creation in CJ." : "Resynced." });
      setConfirmPay(false);
      setConfirmCancel(false);
      router.refresh();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Action failed.", error: true });
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  const canApprove = row.status === "CREATED";
  const canPay = row.status === "APPROVED";
  const canCancel = ["QUEUED", "CREATED", "APPROVED", "NEEDS_ATTENTION"].includes(row.status);
  const canRetry = !row.cjOrderId && ["NEEDS_ATTENTION", "QUEUED"].includes(row.status);
  const canResync = Boolean(row.cjOrderId);

  return <div style={{ display: "grid", gap: 6, minWidth: 220 }}>
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {canApprove && <button type="button" className="button-primary" disabled={busy !== null} onClick={() => act("approve")}>{busy === "approve" ? t("Approving…") : t("Approve")}</button>}
      {canPay && !confirmPay && <button type="button" className="button-primary" disabled={busy !== null} onClick={() => setConfirmPay(true)}>{t("Pay CJ Order")}</button>}
      {canResync && <button type="button" className="button-outline" disabled={busy !== null} onClick={() => act("resync")}>{busy === "resync" ? t("Resyncing…") : t("Resync")}</button>}
      {canRetry && <button type="button" className="button-outline" disabled={busy !== null} onClick={() => act("retry")}>{busy === "retry" ? t("Queuing…") : t("Retry")}</button>}
      {canCancel && !confirmCancel && <button type="button" className="button-outline" disabled={busy !== null} onClick={() => setConfirmCancel(true)}>{t("Cancel")}</button>}
    </div>
    {confirmPay && row.cjCost !== null && <div role="group" aria-label={t("Confirm CJ payment")} style={{ border: "1px solid var(--border, #ddd)", padding: 8, borderRadius: 6 }}>
      <p style={{ margin: "0 0 6px" }}><strong>{t("Pay")}{" "}{usd(row.cjCost)}{" "}{t("from the CJ wallet")}</strong>{" "}{t("for order")}{" "}{row.orderNumber}?{row.isSandbox ? t(" (sandbox — simulated, no real charge)") : t(" This spends real money.")}</p>
      {loss && <label style={{ display: "block", marginBottom: 6 }}><input type="checkbox" checked={allowLoss} onChange={(event) => setAllowLoss(event.target.checked)} />{" "}{t("CJ cost is higher than the customer paid (")}{usd(row.customerAmount)}{t("). Pay anyway.")}</label>}
      <div style={{ display: "flex", gap: 6 }}>
        <button type="button" className="button-primary" disabled={busy !== null || (loss && !allowLoss)} onClick={() => act("pay", { confirmAmount: row.cjCost, ...(loss ? { allowLoss } : {}) })}>{busy === "pay" ? t("Paying…") : `Confirm ${usd(row.cjCost)}`}</button>
        <button type="button" className="button-outline" disabled={busy !== null} onClick={() => setConfirmPay(false)}>{t("Back")}</button>
      </div>
    </div>}
    {confirmCancel && <div role="group" aria-label={t("Confirm CJ cancellation")} style={{ border: "1px solid var(--border, #ddd)", padding: 8, borderRadius: 6 }}>
      <p style={{ margin: "0 0 6px" }}>{t("Cancel the CJ order for")}{" "}{row.orderNumber}{t("? The customer is")}{" "}<strong>{t("not")}</strong>{" "}{t("refunded automatically.")}</p>
      <div style={{ display: "flex", gap: 6 }}>
        <button type="button" className="button-primary" disabled={busy !== null} onClick={() => act("cancel")}>{busy === "cancel" ? t("Cancelling…") : t("Cancel CJ order")}</button>
        <button type="button" className="button-outline" disabled={busy !== null} onClick={() => setConfirmCancel(false)}>{t("Back")}</button>
      </div>
    </div>}
    {message && <p role={message.error ? "alert" : "status"} className={message.error ? "form-error" : undefined} style={{ margin: 0 }}>{message.text}</p>}
  </div>;
}

const controls: Array<[string, string]> = [
  ["run", "Run queue now"],
  ["sync-orders", "Order & tracking sync"],
  ["sync-stock", "Inventory sync"],
  ["sync-prices", "Price sync"],
  ["sync-details", "Product details sync"],
  ["retry-failed-orders", "Retry failed orders"],
  ["retry-dead-jobs", "Retry failed jobs"],
  ["refresh-token", "Refresh token"]
];

/** Manual controls: queue routine work and run the queue in the background worker. */
export function CjManualControls() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  async function run(action: string) {
    setBusy(action);
    setMessage(null);
    try {
      const result = await post<{ queued: number; warning?: string; worker: { ran: boolean; reason?: string; processed: number; succeeded: number; failed: number; dead: number; remaining: number } | null }>("/api/admin/cj/queue", { action });
      const worker = result.worker;
      setMessage({ text: result.warning ?? (worker?.ran ? `${result.queued} queued · ${worker.processed} processed (${worker.succeeded} ok, ${worker.failed} retrying, ${worker.dead} failed) · ${worker.remaining} still due${worker.remaining ? " — click Run queue now again or wait for the scheduled sync" : ""}.` : `${result.queued} queued. ${worker?.reason ?? ""}`), error: Boolean(result.warning) });
      router.refresh();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Failed.", error: true });
    } finally {
      setBusy(null);
    }
  }
  return <div>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {controls.map(([action, label]) => <button key={action} type="button" className={action === "run" ? "button-primary" : "button-outline"} disabled={busy !== null} onClick={() => run(action)}>{busy === action ? "Working…" : label}</button>)}
    </div>
    {message && <p role={message.error ? "alert" : "status"} className={message.error ? "form-error" : undefined}>{message.text}</p>}
  </div>;
}

/** Emergency Disable Switch. */
export function CjEmergencySwitch({ active, reason, since }: { active: boolean; reason: string | null; since: string | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [pauseSales, setPauseSales] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  async function toggle(stop: boolean) {
    setBusy(true);
    setMessage(null);
    try {
      const result = await post<{ productsChanged: number }>("/api/admin/cj/emergency", { stop, ...(stop ? { reason: text || undefined, pauseSales } : {}) });
      setMessage({ text: stop ? `Emergency stop ON.${pauseSales ? ` ${result.productsChanged} CJ product(s) taken off sale.` : ""}` : `Emergency stop OFF.${result.productsChanged ? ` ${result.productsChanged} product(s) back on sale.` : ""}` });
      router.refresh();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Failed.", error: true });
    } finally {
      setBusy(false);
    }
  }
  return <div style={{ border: `2px solid ${active ? "#b42318" : "var(--border, #ddd)"}`, borderRadius: 8, padding: 12 }}>
    {active ? <>
      <p style={{ margin: "0 0 8px", color: "#b42318" }}><strong>{t("EMERGENCY STOP IS ON")}</strong>{since ? ` since ${since}` : ""}{reason ? ` — ${reason}` : ""}{t(". No CJ calls, no CJ payments, queue paused. Paid orders keep queuing and wait.")}</p>
      <button type="button" className="button-primary" disabled={busy} onClick={() => toggle(false)}>{busy ? t("Working…") : t("Turn emergency stop OFF")}</button>
    </> : <>
      <p style={{ margin: "0 0 8px" }}>{t("Stops every CJ API call, CJ payment and background job immediately. Checkout keeps working; paid orders queue until you resume.")}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input aria-label={t("Reason")} placeholder={t("Reason (optional)")} maxLength={300} value={text} onChange={(event) => setText(event.target.value)} />
        <label><input type="checkbox" checked={pauseSales} onChange={(event) => setPauseSales(event.target.checked)} />{" "}{t("Also take CJ products off sale")}</label>
        <button type="button" className="button-primary" style={{ background: "#b42318" }} disabled={busy} onClick={() => toggle(true)}>{busy ? t("Working…") : t("Emergency stop")}</button>
      </div>
    </>}
    {message && <p role={message.error ? "alert" : "status"} className={message.error ? "form-error" : undefined}>{message.text}</p>}
  </div>;
}

/** Retry / cancel one background job. */
export function CjJobActions({ id, status }: { id: string; status: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function act(action: "retry" | "cancel") {
    setBusy(true);
    setError("");
    try {
      await post(`/api/admin/cj/jobs/${id}`, { action });
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }
  return <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
    {["DEAD", "FAILED", "CANCELLED"].includes(status) && <button type="button" className="button-outline" disabled={busy} onClick={() => act("retry")}>{t("Retry")}</button>}
    {["PENDING", "DEAD", "FAILED"].includes(status) && <button type="button" className="button-outline" disabled={busy} onClick={() => act("cancel")}>{t("Cancel")}</button>}
    {error && <small role="alert" className="form-error">{t(error)}</small>}
  </span>;
}

/** Register CJ webhooks (product, stock, order, logistics) to this site's /api/cj/webhook. */
export function CjWebhookRegister({ registeredAt }: { registeredAt: string | null }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  async function register() {
    setBusy(true);
    setMessage(null);
    try {
      const result = await post<{ url: string }>("/api/admin/cj/webhooks/register", {});
      setMessage({ text: `Webhooks registered → ${result.url}` });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Failed.", error: true });
    } finally {
      setBusy(false);
    }
  }
  return <div>
    <p style={{ margin: "0 0 6px" }}>{t("Webhooks:")}{" "}{registeredAt ? `registered ${registeredAt}` : t("not registered (the scheduled sync still reconciles daily)")}.</p>
    <button type="button" className="button-outline" disabled={busy} onClick={register}>{busy ? t("Registering…") : registeredAt ? t("Re-register webhooks") : t("Register webhooks")}</button>
    {message && <p role={message.error ? "alert" : "status"} className={message.error ? "form-error" : undefined}>{message.text}</p>}
  </div>;
}
