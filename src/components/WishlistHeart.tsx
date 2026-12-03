"use client";

import { Heart } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";

// The wishlist API has no "is saved" lookup, so a card starts unsaved; saving is idempotent (upsert) on the server.
export function WishlistHeart({ productId, name }: { productId: string; name: string }) {
  const router = useRouter();
  const { data: session } = useSession();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    if (!session?.user?.id) {
      router.push(`/login?callbackUrl=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(saved ? `/api/account/wishlist/${encodeURIComponent(productId)}` : "/api/account/wishlist", {
        method: saved ? "DELETE" : "POST",
        ...(saved ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId }) })
      });
      if (response.ok) setSaved(!saved);
    } finally {
      setBusy(false);
    }
  }

  return <button type="button" className={`wishlist-heart${saved ? " is-saved" : ""}`} disabled={busy} onClick={toggle} aria-pressed={saved} aria-label={saved ? `Remove ${name} from wishlist` : `Save ${name} to wishlist`}>
    <Heart size={18} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
  </button>;
}
