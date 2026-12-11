"use client";

import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { Alert } from "@/components/AdminAlert";
import { COUPON_CODE_MAX, couponDiscount, type CouponSlot } from "@/lib/coupons";

type Row = { slot: number; code: string; percent: string; saved: CouponSlot };
type Note = { slot: number; tone: "ok" | "bad"; text: string } | null;

export function CouponManager({ initial }: { initial: CouponSlot[] }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<Row[]>(initial.map((slot) => ({ slot: slot.slot, code: slot.code, percent: slot.percent === null ? "" : String(slot.percent), saved: slot })));
  const [busy, setBusy] = useState<number | null>(null);
  const [note, setNote] = useState<Note>(null);
  const update = (slot: number, changes: Partial<Row>) => setRows((current) => current.map((row) => row.slot === slot ? { ...row, ...changes } : row));

  async function save(row: Row) {
    const code = row.code.trim();
    const percent = row.percent.trim() === "" ? null : Number(row.percent);
    if (code && (percent === null || !Number.isFinite(percent) || percent < 0 || percent > 100)) {
      setNote({ slot: row.slot, tone: "bad", text: t("The discount must be between 0 and 100%.") });
      return;
    }
    setBusy(row.slot); setNote(null);
    try {
      const response = await fetch("/api/admin/coupons", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slot: row.slot, code, percent: code ? percent : null }) });
      const body = await response.json().catch(() => null) as { saved?: CouponSlot; error?: string } | null;
      if (!response.ok || !body?.saved) throw new Error(body?.error ?? t("We could not save the coupon. Please try again."));
      const saved = body.saved;
      update(row.slot, { code: saved.code, percent: saved.percent === null ? "" : String(saved.percent), saved });
      setNote({ slot: row.slot, tone: "ok", text: saved.code ? t("Coupon saved.") : t("Coupon slot cleared.") });
    } catch (error) {
      setNote({ slot: row.slot, tone: "bad", text: t(error instanceof Error ? error.message : "We could not save the coupon. Please try again.") });
    } finally { setBusy(null); }
  }

  return <div style={{ display: "grid", gap: 12 }}>
    <div className="dbz-table-wrap">
      <table className="dbz-table coupon-table">
        <thead><tr><th>#</th><th>{t("Discount %")}</th><th>{t("Coupon Code")}</th><th>{t("Save")}</th></tr></thead>
        <tbody>{rows.map((row) => {
          const dirty = row.code.trim() !== row.saved.code || (row.percent.trim() === "" ? null : Number(row.percent)) !== row.saved.percent;
          const example = row.percent.trim() !== "" ? couponDiscount(10000, Number(row.percent)) : null;
          return <tr key={row.slot}>
            <td data-label="#"><strong>{t.num(row.slot)}</strong></td>
            <td data-label={t("Discount %")}><div className="coupon-percent"><input className="dbz-input" type="number" min={0} max={100} step="0.01" inputMode="decimal" value={row.percent} onChange={(event) => update(row.slot, { percent: event.target.value })} aria-label={`${t("Discount %")} ${row.slot}`} placeholder="10" /><span>%</span></div></td>
            <td data-label={t("Coupon Code")}><input className="dbz-input" value={row.code} maxLength={COUPON_CODE_MAX} onChange={(event) => update(row.slot, { code: event.target.value })} aria-label={`${t("Coupon Code")} ${row.slot}`} placeholder="SAVE10" />
              {example && row.code.trim() ? <small className="coupon-example">{t("Example")}: ৳10,000 → ৳{example.finalTotal.toLocaleString("en-US")}</small> : null}</td>
            <td data-label={t("Save")}><button className="dbz-btn primary" type="button" disabled={busy !== null || !dirty} onClick={() => void save(row)}>{busy === row.slot ? <Loader2 size={15} className="dbz-spin" aria-hidden /> : <Check size={15} aria-hidden />}{t("Save")}</button>
              {note?.slot === row.slot ? <div style={{ marginTop: 6 }}><Alert tone={note.tone}>{note.text}</Alert></div> : null}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </div>;
}
