"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useSession } from "next-auth/react";
import { CONSENT_CHANGED_EVENT, readConsent, visitorId } from "@/lib/analytics-client";
import { useI18n } from "@/components/I18nProvider";

const DISMISS_KEY = "gramerbazaar-push-dismissed";
const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

function base64UrlToUint8Array(value: string) {
  const padded = `${value}${"=".repeat((4 - (value.length % 4)) % 4)}`.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

function pushSupported() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && Boolean(PUBLIC_KEY);
}

async function currentSubscription() {
  const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return { registration, subscription: await registration.pushManager.getSubscription() };
}

async function saveSubscription(subscription: PushSubscription) {
  await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: subscription.toJSON(), visitorId: visitorId() ?? undefined })
  });
}

const subscribeConsent = (callback: () => void) => {
  window.addEventListener(CONSENT_CHANGED_EVENT, callback);
  return () => window.removeEventListener(CONSENT_CHANGED_EVENT, callback);
};

/**
 * Browser notifications opt-in (order updates, cart reminders, price drops, promotions).
 * variant "prompt": small card shown once to visitors who accepted marketing cookies or are signed in.
 * variant "settings": on/off switch for Account → Notifications.
 */
export function PushOptIn({ variant = "prompt" }: { variant?: "prompt" | "settings" }) {
  const { t } = useI18n();
  const { status } = useSession();
  const supported = useSyncExternalStore(() => () => undefined, pushSupported, () => false);
  const isIos = useSyncExternalStore(() => () => undefined, () => /iPhone|iPad/.test(navigator.userAgent), () => false);
  const marketing = useSyncExternalStore(subscribeConsent, () => readConsent().marketing, () => false);
  const [state, setState] = useState<"unknown" | "on" | "off" | "blocked">("unknown");
  const [dismissed, setDismissed] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    void currentSubscription().then(({ subscription }) => {
      if (cancelled) return;
      if (Notification.permission === "denied") setState("blocked");
      else setState(subscription ? "on" : "off");
      // Signed in now: attach this browser's subscription to the account.
      if (subscription && status === "authenticated") void saveSubscription(subscription);
      try {
        const until = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
        setDismissed(until > Date.now());
      } catch {
        setDismissed(false);
      }
    }).catch(() => setState("off"));
    return () => { cancelled = true; };
  }, [supported, status]);

  async function enable() {
    setBusy(true);
    setMessage("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "blocked" : "off");
        setMessage(permission === "denied" ? "Notifications are blocked in your browser settings." : "");
        return;
      }
      const { registration } = await currentSubscription();
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToUint8Array(PUBLIC_KEY) });
      await saveSubscription(subscription);
      setState("on");
      setMessage(t("Notifications are on for this device."));
    } catch {
      setMessage(t("Notifications could not be turned on in this browser."));
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const { subscription } = await currentSubscription();
      if (subscription) {
        await fetch("/api/push/subscribe", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: subscription.endpoint }) });
        await subscription.unsubscribe();
      }
      setState("off");
      setMessage(t("Notifications are off for this device."));
    } finally {
      setBusy(false);
    }
  }

  function dismiss() {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now() + 30 * 86400000)); } catch { /* ignore */ }
    setDismissed(true);
  }

  if (variant === "settings") {
    if (!supported) return <p><small>{t("Browser notifications are not available in this browser")}{isIos ? t(" — on iPhone / iPad, tap Share → Add to Home Screen, open GramerBazaar from the Home Screen, then turn them on here") : ""}.</small></p>;
    return <section className="portal-card" aria-labelledby="push-settings-heading" style={{ marginBottom: 16 }}>
      <h2 id="push-settings-heading">{t("Browser notifications")}</h2>
      <p>{t("Order shipped / delivered, cart reminders, price drops and offers on this device.")}</p>
      {state === "blocked" ? <p>{t("Blocked in your browser settings. Allow notifications for this site to turn them on.")}</p>
        : state === "on" ? <button type="button" className="button-outline" disabled={busy} onClick={() => void disable()}>{t("Turn off on this device")}</button>
          : <button type="button" className="button-primary" disabled={busy || state === "unknown"} onClick={() => void enable()}>{t("Turn on notifications")}</button>}
      {message && <p role="status">{t(message)}</p>}
    </section>;
  }

  if (!supported || state !== "off" || dismissed || (!marketing && status !== "authenticated")) return null;
  return <aside aria-label={t("Notifications")} style={{ position: "fixed", right: 12, bottom: 88, zIndex: 55, maxWidth: 320, background: "var(--surface, #fff)", border: "1px solid #e2e8e4", borderRadius: 14, padding: 14, boxShadow: "0 8px 26px rgba(0,0,0,.14)" }}>
    <p style={{ margin: "0 0 8px" }}><strong>{t("🔔 Get order updates & deals")}</strong><br /><small>{t("Shipping and delivery alerts, cart reminders and price drops. Turn off anytime.")}</small></p>
    <div style={{ display: "flex", gap: 8 }}>
      <button type="button" className="button-primary" disabled={busy} onClick={() => void enable()}>{t("Turn on")}</button>
      <button type="button" className="button-outline" onClick={dismiss}>{t("Not now")}</button>
    </div>
    {message && <p role="status"><small>{t(message)}</small></p>}
  </aside>;
}
