"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

export function AdminProductReview({ productId, approvalStatus }: { productId: string; approvalStatus: "PENDING" | "APPROVED" | "REJECTED" }) {
  const { t } = useI18n();
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function review(approved: boolean) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/products/${productId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(approved ? { approved: true } : { approved: false, rejectionReason: reason })
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        throw new Error(typeof body === "object" && body !== null && "error" in body
          ? String(body.error)
          : "We could not update this product.");
      }
      setReason("");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We could not update this product.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="admin-product-review">
    {approvalStatus !== "APPROVED" && <button className="button-primary" type="button" disabled={busy} onClick={() => review(true)}>{busy ? t("Updating…") : t("Approve")}</button>}
    {approvalStatus !== "REJECTED" && <div className="admin-product-rejection">
      <label htmlFor={`rejection-${productId}`}>{t("Rejection reason")}</label>
      <textarea id={`rejection-${productId}`} value={reason} maxLength={1000} required onChange={(event) => setReason(event.currentTarget.value)} />
      <button className="button-outline" type="button" disabled={busy || !reason.trim()} onClick={() => review(false)}>{busy ? t("Updating…") : approvalStatus === "APPROVED" ? t("Revoke approval") : t("Reject")}</button>
    </div>}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
  </div>;
}
