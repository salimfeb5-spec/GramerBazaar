"use client";

import { useEffect } from "react";

export function OrderNotificationReader({ orderId }: { orderId: string }) {
  useEffect(() => {
    let cancelled = false;
    async function markRead() {
      try {
        const response = await fetch("/api/account/notifications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId })
        });
        const body: unknown = await response.json();
        if (cancelled || !response.ok || typeof body !== "object" || body === null || !("unreadCount" in body) || typeof body.unreadCount !== "number") return;
        window.dispatchEvent(new CustomEvent("gramerbazaar-notifications-change", { detail: { unreadCount: body.unreadCount } }));
      } catch (error) {
        console.error("Could not mark the order notification as read.", error);
      }
    }
    void markRead();
    return () => { cancelled = true; };
  }, [orderId]);
  return null;
}
