"use client";

import { useEffect, useRef } from "react";
import { trackEvent } from "@/lib/analytics-client";

/** Fires one first-party analytics event when rendered (e.g. PRODUCT_VIEW on a product page). */
export function TrackEvent({ type, productId }: { type: "PRODUCT_VIEW" | "CHECKOUT_STARTED"; productId?: string }) {
  const sent = useRef("");
  useEffect(() => {
    const key = `${type}:${productId ?? ""}`;
    if (sent.current === key) return;
    sent.current = key;
    void trackEvent(type, { productId });
  }, [type, productId]);
  return null;
}
