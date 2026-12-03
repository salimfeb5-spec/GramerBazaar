"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

export function AdminProductBulkActions({ productIds, children }: { productIds: string[]; children: ReactNode }) {
  const { t } = useI18n();
  const router = useRouter();
  const queueRef = useRef<HTMLDivElement>(null);
  const [selectedCount, setSelectedCount] = useState(0);
  const [selectAll, setSelectAll] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const queue = queueRef.current;
    const updateSelection = () => {
      const checkboxes = queue?.querySelectorAll<HTMLInputElement>('input[name="pending-product-select"]') ?? [];
      const checked = [...checkboxes].filter((checkbox) => checkbox.checked);
      setSelectedCount(checked.length);
      setSelectAll(checkboxes.length > 0 && checked.length === checkboxes.length);
    };
    queue?.addEventListener("change", updateSelection);
    return () => queue?.removeEventListener("change", updateSelection);
  }, []);

  function toggleAll(checked: boolean) {
    queueRef.current?.querySelectorAll<HTMLInputElement>('input[name="pending-product-select"]').forEach((checkbox) => { checkbox.checked = checked; });
    setSelectAll(checked);
    setSelectedCount(checked ? productIds.length : 0);
  }

  async function execute(approved: boolean) {
    const ids = [...(queueRef.current?.querySelectorAll<HTMLInputElement>('input[name="pending-product-select"]:checked') ?? [])].map((checkbox) => checkbox.value);
    if (!ids.length) return;
    if (!approved && !rejectReason.trim()) {
      setError(t("Enter a rejection reason before rejecting selected products."));
      return;
    }
    if (!window.confirm(`${approved ? "Approve" : "Reject"} ${ids.length} selected product${ids.length === 1 ? "" : "s"}?`)) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/products/bulk", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productIds: ids, approved, ...(approved ? {} : { rejectionReason: rejectReason.trim() }) })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : `Selected products could not be ${approved ? "approved" : "rejected"}.`);
      const count = typeof body === "object" && body !== null && "count" in body ? Number(body.count) : ids.length;
      setMessage(`${count} product${count === 1 ? "" : "s"} ${approved ? "approved" : "rejected"} successfully.`);
      setRejectReason("");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : `Selected products could not be ${approved ? "approved" : "rejected"}.`);
    } finally {
      setBusy(false);
    }
  }

  return <section className="admin-bulk-queue">
    <div className="admin-bulk-toolbar">
      <label><input type="checkbox" checked={selectAll} onChange={(event) => toggleAll(event.currentTarget.checked)} />{" "}{t("Select All")}</label>
      <strong>{t.num(selectedCount)}{" "}{t("selected")}</strong>
      <button className="button-primary" type="button" disabled={!selectedCount || busy} onClick={() => execute(true)}>{busy ? t("Processing…") : t("Approve Selected")}</button>
      <input aria-label={t("Bulk rejection reason")} maxLength={1000} placeholder={t("Rejection reason required")} value={rejectReason} onChange={(event) => setRejectReason(event.currentTarget.value)} />
      <button className="button-outline" type="button" disabled={!selectedCount || busy || !rejectReason.trim()} onClick={() => execute(false)}>{t("Reject Selected")}</button>
    </div>
    {error && <p className="form-error" role="alert">{t(error)}</p>}
    {message && <p className="form-success" role="status">{t(message)}</p>}
    <div className="admin-product-queue" ref={queueRef}>{children}</div>
  </section>;
}
