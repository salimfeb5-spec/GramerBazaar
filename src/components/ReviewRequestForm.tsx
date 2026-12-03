"use client";

import Link from "next/link";
import { useState } from "react";
import { SafeImage } from "@/components/SafeImage";
import { useI18n } from "@/components/I18nProvider";

export type ReviewProduct = { id: string; name: string; image: string | null; href: string | null; alreadyReviewed: boolean };

const labels = ["", "Poor", "Fair", "Good", "Very good", "Excellent"];

function Stars({ name, value, onChange, productName }: { name: string; value: number; onChange: (value: number) => void; productName: string }) {
  const { t } = useI18n();
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return <fieldset className="rr-stars" onMouseLeave={() => setHover(0)}>
    <legend className="sr-only">{t("Rating for")}{" "}{productName}</legend>
    {[1, 2, 3, 4, 5].map((star) => <label key={star} className={star <= shown ? "is-on" : undefined} onMouseEnter={() => setHover(star)}>
      <input type="radio" name={name} value={star} checked={value === star} onChange={() => onChange(star)} />
      <span aria-hidden="true">★</span>
      <span className="sr-only">{t.num(star)}{" "}{t("star")}{star === 1 ? "" : "s"} — {labels[star]}</span>
    </label>)}
    <span className="rr-star-label" aria-live="polite">{shown ? `${shown} star${shown === 1 ? "" : "s"} · ${labels[shown]}` : t("Tap a star")}</span>
  </fieldset>;
}

/** One-page review form opened from the review request email (no sign-in needed). */
export function ReviewRequestForm({ token, products }: { token: string; products: ReviewProduct[] }) {
  const { t } = useI18n();
  const open = products.filter((product) => !product.alreadyReviewed);
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<number | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    const reviews = open.filter((product) => ratings[product.id]).map((product) => ({ productId: product.id, rating: ratings[product.id], body: (texts[product.id] ?? "").trim() }));
    if (!reviews.length) { setError(open.length > 1 ? "Choose a star rating for at least one product." : "Choose a star rating."); return; }
    setBusy(true);
    try {
      const response = await fetch(`/api/review-requests/${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reviews }) });
      const data: unknown = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data === "object" && data !== null && "error" in data ? String(data.error) : "Your review could not be saved. Please try again.");
      setDone(reviews.length);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Your review could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  if (done !== null) return <section className="rr-done" role="status">
    <p className="rr-done-icon" aria-hidden="true">✓</p>
    <h2>{t("Thank you!")}</h2>
    <p>{t("Your review")}{done === 1 ? t(" was") : t("s were")}{" "}{t("submitted.")}{" "}{done === 1 ? t("It appears") : t("They appear")}{" "}{t("on the product page after a quick check.")}</p>
    <Link className="button-primary" href="/">{t("Continue shopping")}</Link>
  </section>;

  if (!open.length) return <p className="notice">{t("You have already reviewed every product in this order. Thank you!")}</p>;

  return <form onSubmit={submit} className="rr-form" noValidate>
    {products.map((product) => <article key={product.id} className={`rr-product${product.alreadyReviewed ? " is-done" : ""}`}>
      <div className="rr-product-head">
        <SafeImage src={product.image} alt="" width={72} height={72} className="rr-thumb" />
        <h2>{product.href ? <a href={product.href} target="_blank" rel="noreferrer">{product.name}</a> : product.name}</h2>
      </div>
      {product.alreadyReviewed ? <p className="rr-already">{t("You already reviewed this product.")}</p> : <>
        <Stars name={`rating-${product.id}`} value={ratings[product.id] ?? 0} onChange={(value) => setRatings({ ...ratings, [product.id]: value })} productName={product.name} />
        <label className="rr-text">
          <span>{t("Share your experience")}{" "}<small>{t("(optional)")}</small></span>
          <textarea rows={4} maxLength={2000} value={texts[product.id] ?? ""} onChange={(event) => setTexts({ ...texts, [product.id]: event.target.value })} placeholder={t("What did you like? How is the quality?")} />
        </label>
      </>}
    </article>)}
    {error && <p role="alert" className="mk-feedback mk-feedback-error">{t(error)}</p>}
    <button type="submit" className="button-primary rr-submit" disabled={busy}>{busy ? t("Submitting…") : open.length > 1 ? t("Submit Reviews") : t("Submit Review")}</button>
    <p className="rr-note">{t("Reviews are linked to your verified purchase. This link works once.")}</p>
  </form>;
}
