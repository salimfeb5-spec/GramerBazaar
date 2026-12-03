"use client";

import { useEffect, useState } from "react";
import { playNotificationSound } from "@/lib/notification-sound";

export function NotificationSoundToggle() {
  const [enabled, setEnabled] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/account/notifications", { cache: "no-store" })
      .then((response) => response.json())
      .then((result: unknown) => {
        if (active && typeof result === "object" && result !== null && "soundEnabled" in result && typeof result.soundEnabled === "boolean") setEnabled(result.soundEnabled);
      })
      .catch(() => undefined)
      .finally(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, []);

  async function change(next: boolean) {
    const previous = enabled;
    setEnabled(next);
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/account/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ soundEnabled: next })
      });
      if (!response.ok) throw new Error("We could not save your sound setting.");
      window.dispatchEvent(new CustomEvent("gramerbazaar-sound-change", { detail: { soundEnabled: next } }));
      if (next) playNotificationSound();
    } catch (caught) {
      setEnabled(previous);
      setError(caught instanceof Error ? caught.message : "We could not save your sound setting.");
    } finally {
      setSaving(false);
    }
  }

  return <div className="notification-sound-setting">
    <label>
      <span>Notification Sound</span>
      <select value={enabled ? "on" : "off"} disabled={!loaded || saving} onChange={(event) => void change(event.target.value === "on")} aria-label="Notification sound">
        <option value="on">ON</option>
        <option value="off">OFF</option>
      </select>
    </label>
    {error && <p role="alert" className="form-error">{error}</p>}
  </div>;
}
