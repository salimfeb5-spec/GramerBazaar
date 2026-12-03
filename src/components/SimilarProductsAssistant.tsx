"use client";

import Link from "next/link";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import type { Product } from "@/lib/catalog";
import { formatCurrency } from "@/lib/currency";
import { useI18n } from "@/components/I18nProvider";

type Answer = { answer: string; products: Product[] };

function parseAnswer(value: unknown): Answer | null {
  if (typeof value !== "object" || value === null || !("answer" in value) ||
      typeof value.answer !== "string" || !("products" in value) || !Array.isArray(value.products)) return null;
  const products = value.products.filter((item): item is Product =>
    typeof item === "object" && item !== null &&
    "id" in item && typeof item.id === "string" &&
    "name" in item && typeof item.name === "string" &&
    "category" in item && typeof item.category === "string" &&
    "price" in item && typeof item.price === "number"
  );
  return { answer: value.answer, products };
}

export function SimilarProductsAssistant({ productId, name, description }: {
  productId: string;
  name: string;
  description: string;
}) {
  const { t } = useI18n();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function findSimilar() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: `Find products similar to ${name}. ${description}`.slice(0, 300),
          mode: "similar",
          excludeProductId: productId
        })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error("The Bazaar shopping assistant is temporarily unavailable. You can still browse similar finds below.");
      const parsed = parseAnswer(body);
      if (!parsed) throw new Error("The Bazaar shopping assistant is temporarily unavailable. You can still browse similar finds below.");
      setAnswer(parsed);
    } catch (caught) {
      setError(t("The Bazaar shopping assistant is temporarily unavailable. You can still browse similar finds below."));
    } finally {
      setBusy(false);
    }
  }

  return <section style={{ marginTop: 32 }}>
    <h2>{t("Find similar with Bazaar AI")}</h2>
    <button className="button-outline" type="button" disabled={busy} onClick={findSimilar}><Sparkles size={14} />{busy ? t("Finding similar finds…") : t("Recommend similar products")}</button>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {answer && <>
      <p className="ai-answer">{answer.answer}</p>
      <div className="portal-grid">{answer.products.map((item) => <Link className="portal-card" href={`/products/${encodeURIComponent(item.id)}`} key={item.id}>
        <strong>{item.name}</strong><p>{item.category}</p><strong>{t.money(item.price)}</strong>
      </Link>)}</div>
    </>}
  </section>;
}
