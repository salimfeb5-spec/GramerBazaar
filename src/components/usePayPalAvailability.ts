"use client";

import { useEffect, useState } from "react";

export { PAYPAL_UNAVAILABLE_MESSAGE } from "@/lib/payment-availability-messages";

export type PayPalAvailability =
  | { status: "loading" }
  | { status: "ready"; paypal: boolean; unsupportedProductIds: string[] };

/**
 * Whether PayPal / Venmo / Pay Later can be offered for these products: only when every vendor has
 * a verified PayPal account. Until the answer arrives PayPal options are treated as unavailable.
 */
export function usePayPalAvailability(productIds: string[]): PayPalAvailability {
  const key = [...new Set(productIds)].sort().join(",");
  const [result, setResult] = useState<{ key: string; paypal: boolean; unsupportedProductIds: string[] } | null>(null);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    fetch(`/api/checkout/payment-availability?productIds=${encodeURIComponent(key)}`, { signal: controller.signal, cache: "no-store" })
      .then((response) => response.json() as Promise<unknown>)
      .then((body) => {
        const record = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
        setResult({
          key,
          paypal: record.paypal === true,
          unsupportedProductIds: Array.isArray(record.unsupportedProductIds) ? record.unsupportedProductIds.filter((id): id is string => typeof id === "string") : []
        });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setResult({ key, paypal: false, unsupportedProductIds: [] });
      });
    return () => controller.abort();
  }, [key]);

  if (!key || !result || result.key !== key) return { status: "loading" };
  return { status: "ready", paypal: result.paypal, unsupportedProductIds: result.unsupportedProductIds };
}
