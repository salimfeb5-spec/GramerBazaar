"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function WishlistButton({ productId, initialSaved = false, signedIn = true }: { productId: string; initialSaved?: boolean; signedIn?: boolean }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initialSaved);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function toggle() {
    if (!signedIn) {
      router.push(`/login?callbackUrl=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(saved ? `/api/account/wishlist/${encodeURIComponent(productId)}` : "/api/account/wishlist", {
        method: saved ? "DELETE" : "POST",
        ...(saved ? {} : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productId })
        })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Wishlist update failed.");
      setSaved(!saved);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Wishlist update failed.");
    } finally {
      setBusy(false);
    }
  }

  return <div><button className="button-outline" type="button" disabled={busy} onClick={toggle}>{busy ? "Saving…" : saved ? "Remove from wishlist" : "Save to wishlist"}</button>{error && <p role="alert" className="form-error">{error}</p>}</div>;
}
