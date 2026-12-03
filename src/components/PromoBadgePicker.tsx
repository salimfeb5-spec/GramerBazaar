"use client";

import { useState } from "react";
import { PROMO_BADGES, promoBadgeLabels, type PromoBadge } from "@/lib/promo-badge";
import { useI18n } from "@/components/I18nProvider";

type Choice = PromoBadge | "NONE";

/**
 * "Product badge (optional)" radio group in the vendor Add / Edit Product form. One badge per product.
 * The checked radio is submitted with the form (name="promoBadge"). When editing an existing product
 * the choice is also saved immediately (display-only: no re-approval, price and stock untouched).
 */
export function PromoBadgePicker({ productId, initial }: { productId?: string; initial?: string | null }) {
  const { t } = useI18n();
  const [value, setValue] = useState<Choice>(initial && (PROMO_BADGES as readonly string[]).includes(initial) ? initial as PromoBadge : "NONE");
  const [saved, setSaved] = useState<Choice>(value);
  const [status, setStatus] = useState<{ tone: "ok" | "error" | "busy"; text: string } | null>(null);

  async function choose(next: Choice) {
    setValue(next);
    if (!productId) return;
    setStatus({ tone: "busy", text: "Saving badge…" });
    try {
      const response = await fetch(`/api/vendor/products/${encodeURIComponent(productId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ promoBadge: next === "NONE" ? null : next })
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message = typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : "The badge could not be saved.";
        throw new Error(message);
      }
      setSaved(next);
      setStatus({ tone: "ok", text: next === "NONE" ? "Badge removed from your product." : `Saved. “${promoBadgeLabels[next]}” now shows on your product.` });
    } catch (caught) {
      setValue(saved);
      setStatus({ tone: "error", text: caught instanceof Error ? caught.message : "The badge could not be saved." });
    }
  }

  const options: { value: Choice; label: string }[] = [{ value: "NONE", label: "None" }, ...PROMO_BADGES.map((badge) => ({ value: badge, label: promoBadgeLabels[badge] }))];
  return <fieldset className="field-grid-full promo-badge-picker">
    <legend>{t("Product badge")}{" "}<small>{t("(optional)")}</small></legend>
    <p>{t("Show a red label on the top-right of your product photo. Pick one.")}{productId ? t(" Changes are saved right away and do not need admin re-approval.") : ""}</p>
    <div className="promo-badge-options" role="radiogroup" aria-label={t("Product badge")}>
      {options.map((option) => <label key={option.value} className={`promo-badge-option${value === option.value ? " is-selected" : ""}`}>
        <input type="radio" name="promoBadge" value={option.value} checked={value === option.value} disabled={status?.tone === "busy"} onChange={() => void choose(option.value)} />
        {option.value === "NONE" ? <span>{t("None")}</span> : <span className="promo-badge promo-badge-sample">{option.label}</span>}
      </label>)}
    </div>
    {status && <p className={status.tone === "error" ? "form-error" : "form-success"} role={status.tone === "error" ? "alert" : "status"}>{status.text}</p>}
  </fieldset>;
}
