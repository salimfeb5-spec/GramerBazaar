"use client";

import { useI18n } from "@/components/I18nProvider";
import { priceDisplay } from "@/lib/pricing";

/**
 * Daraz / Amazon style price: selling price, original price struck through in gray, and the discount.
 * card: "-20%" red badge style; detail: "Save 20%". Without a higher original price only the selling price shows.
 */
export function PriceTag({ price, compareAt, adjustment = 0, variant = "card" }: { price: number; compareAt?: number | null; adjustment?: number; variant?: "card" | "detail" }) {
  const { t } = useI18n();
  const shown = priceDisplay(price, compareAt, adjustment);
  if (variant === "detail") return <div className={`price-tag-detail${shown.percent > 0 ? " has-discount" : ""}`}>
    {shown.percent > 0 ? <span className="price-save">{t("Save {percent}%", { percent: t.digits(String(shown.percent)) })}</span> : null}
    <div className="price-tag-detail-row">
      <h2 className="product-purchase-price">{t.money(shown.selling)}</h2>
      {shown.original !== null ? <s className="price-original" aria-label={t("Original price {price}", { price: t.money(shown.original) })}>{t.money(shown.original)}</s> : null}
    </div>
  </div>;
  return <span className="price-tag">
    <span className="product-price">{t.money(shown.selling)}</span>
    {shown.original !== null ? <s className="price-original" aria-label={t("Original price {price}", { price: t.money(shown.original) })}>{t.money(shown.original)}</s> : null}
  </span>;
}

/** Red "-20%" badge for product card images. */
export function DiscountBadge({ price, compareAt }: { price: number; compareAt?: number | null }) {
  const { t } = useI18n();
  const shown = priceDisplay(price, compareAt);
  return shown.percent > 0 ? <span className="discount-badge" aria-label={t("{percent}% off", { percent: t.digits(String(shown.percent)) })}>-{t.digits(String(shown.percent))}%</span> : null;
}
