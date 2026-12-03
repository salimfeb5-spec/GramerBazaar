"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

export function AdminReviewActions({ reviewId, mediaIds, pending }: { reviewId: string; mediaIds: string[]; pending: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function act(url: string, method: "PATCH" | "DELETE", status?: "APPROVED" | "REJECTED") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, { method, ...(status ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) } : {}) });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(typeof result === "object" && result !== null && "error" in result ? String(result.error) : "Action failed.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Action failed.");
    } finally { setBusy(false); }
  }
  return <div>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {pending && <><button className="button-primary" disabled={busy} onClick={() => act(`/api/admin/reviews/${reviewId}`, "PATCH", "APPROVED")}>{t("Approve")}</button>{" "}
    <button className="button-outline" disabled={busy} onClick={() => act(`/api/admin/reviews/${reviewId}`, "PATCH", "REJECTED")}>{t("Reject")}</button></>}
    {mediaIds.map((id, index) => <button key={id} className="button-outline" disabled={busy} onClick={() => act(`/api/admin/review-media/${id}`, "DELETE")}>{t("Delete media")}{" "}{t.num(index + 1)}</button>)}
  </div>;
}
