"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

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
  const { t } = useI18n();
  const [message, setMessage] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(trackingNumber);
      setMessage(t("Tracking number copied."));
    } catch {
      setMessage(t("Could not copy. Select the tracking number and copy it manually."));
    }
  }

  return <span>
    <button className="button-outline" type="button" onClick={copy}>{t("Copy Tracking Number")}</button>
    <span role="status" style={{ marginLeft: 8 }}>{t(message)}</span>
  </span>;
}
