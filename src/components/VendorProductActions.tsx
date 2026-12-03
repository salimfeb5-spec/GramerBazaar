"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { isModeratedProductStatus, productStatusLabels, type ProductStatus } from "@/lib/product-status";
import { useI18n } from "@/components/I18nProvider";

export function VendorProductActions({ productId, active, status, approved }: { productId: string; active: boolean; status: ProductStatus; approved: boolean }) {
  const { t } = useI18n();
  // Admin-hidden or suspended products: sellers cannot publish, sell or unpublish them.
  const moderated = isModeratedProductStatus(status);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  async function toggle() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/vendor/products/${productId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: status === "SOLD" ? "ACTIVE" : status === "ACTIVE" && active ? "SOLD" : "ACTIVE" })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Update failed.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  }
  const nextStatus = status === "SOLD" ? "ACTIVE" : status === "ACTIVE" && active ? "SOLD" : "ACTIVE";
  async function deleteProduct() {
    if (!window.confirm(t("Delete this product? Products with order history cannot be deleted."))) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/vendor/products/${productId}`, { method: "DELETE" });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Delete failed.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Delete failed.");
    } finally {
      setBusy(false);
    }
  }
  return <div className="vendor-product-actions" style={{ marginTop: 12 }}>
    <Link className="button-outline" href={`/vendor/products/${productId}`}>{t("View")}</Link>
    <Link className="button-light" href={`/vendor/products/${productId}/edit`}>{t("Edit")}</Link>
    {moderated && <p className="notice" style={{ margin: "8px 0 0" }}>{t(productStatusLabels[status])}{t(". Contact support to review this listing.")}</p>}
    {approved && !moderated && <button className="button-outline" disabled={busy} onClick={toggle}>{busy ? t("Updating…") : nextStatus === "SOLD" ? t("Mark Sold") : status === "SOLD" ? t("Mark Active Again") : active ? t("Mark Sold") : t("Mark Active")}</button>}
    {approved && status === "ACTIVE" && <button className="button-light" disabled={busy} onClick={async () => {
      setBusy(true);
      setError("");
      try {
        const response = await fetch(`/api/vendor/products/${productId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "DRAFT" }) });
        const body: unknown = await response.json();
        if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Update failed.");
        router.refresh();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Update failed.");
      } finally {
        setBusy(false);
      }
    }}>{t("Move to Draft")}</button>}
    <button className="button-light" disabled={busy} onClick={deleteProduct}>{t("Delete")}</button>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
  </div>;
}
