"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export function AdminOrdersAutoRefresh() {
  const router = useRouter();

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [router]);

  return null;
}

export function CopyTrackingNumber({ trackingNumber }: { trackingNumber: string }) {
  const [message, setMessage] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(trackingNumber);
      setMessage("Tracking number copied.");
    } catch {
      setMessage("Could not copy. Select the tracking number and copy it manually.");
    }
  }

  return <span>
    <button className="button-outline" type="button" onClick={copy}>Copy Tracking Number</button>
    <span role="status" style={{ marginLeft: 8 }}>{message}</span>
  </span>;
}
