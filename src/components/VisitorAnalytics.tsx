"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CONSENT_CHANGED_EVENT, readConsent, saveConsent, trackEvent } from "@/lib/analytics-client";
import { useI18n } from "@/components/I18nProvider";

const WELCOME_KEY = "gramerbazaar-welcome-back";

function subscribe(callback: () => void) {
  window.addEventListener(CONSENT_CHANGED_EVENT, callback);
  return () => window.removeEventListener(CONSENT_CHANGED_EVENT, callback);
}
const consentSnapshot = () => {
  const consent = readConsent();
  return `${consent.decided ? 1 : 0}${consent.analytics ? 1 : 0}${consent.marketing ? 1 : 0}`;
};

/**
 * Cookie consent banner + first-party page-view tracking (source attribution on the landing page).
 * Also shows a small "Welcome back" note for returning visitors (once a day).
 */
export function VisitorAnalytics() {
  const { t } = useI18n();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const consentKey = useSyncExternalStore(subscribe, consentSnapshot, () => "100");
  const decided = consentKey[0] === "1";
  const analytics = consentKey[1] === "1";
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [customize, setCustomize] = useState(false);
  const [choice, setChoice] = useState({ analytics: true, marketing: true });
  const [welcome, setWelcome] = useState(false);
  const lastPath = useRef("");
  const landed = useRef(false);

  useEffect(() => {
    const open = () => { setSettingsOpen(true); setCustomize(true); };
    window.addEventListener("gramerbazaar-analytics-settings", open);
    return () => window.removeEventListener("gramerbazaar-analytics-settings", open);
  }, []);

  useEffect(() => {
    if (!analytics || !pathname || lastPath.current === pathname) return;
    lastPath.current = pathname;
    const landing = !landed.current;
    landed.current = true;
    void trackEvent("PAGE_VIEW", { landing }).then((result) => {
      if (!landing || !result?.returning) return;
      try {
        const today = new Date().toISOString().slice(0, 10);
        if (localStorage.getItem(WELCOME_KEY) === today) return;
        localStorage.setItem(WELCOME_KEY, today);
      } catch {
        return;
      }
      setWelcome(true);
      window.setTimeout(() => setWelcome(false), 6000);
    });
  }, [analytics, pathname, searchParams]);

  function choose(nextAnalytics: boolean, nextMarketing: boolean) {
    saveConsent(nextAnalytics, nextMarketing);
    setSettingsOpen(false);
    setCustomize(false);
    lastPath.current = "";
  }

  const showBanner = !decided || settingsOpen;
  return <>
    {welcome && <div className="welcome-back-toast" role="status" style={{ position: "fixed", left: 16, bottom: 88, zIndex: 60, background: "var(--surface, #fff)", border: "1px solid #e2e8e4", borderRadius: 12, padding: "10px 14px", boxShadow: "0 6px 24px rgba(0,0,0,.12)" }}>{t("👋 Welcome back!")}{" "}<button type="button" className="button-link" onClick={() => setWelcome(false)} aria-label={t("Dismiss")}>×</button>
    </div>}
    {showBanner && <aside className="analytics-consent" aria-label={t("Cookie preferences")} style={{ position: "fixed", left: 12, right: 12, bottom: 12, zIndex: 70, maxWidth: 560, margin: "0 auto", background: "var(--surface, #fff)", border: "1px solid #e2e8e4", borderRadius: 14, padding: 16, boxShadow: "0 10px 30px rgba(0,0,0,.15)" }}>
      <p style={{ margin: "0 0 10px" }}><strong>{t("Cookies on GramerBazaar.")}</strong>{" "}{t("We use necessary cookies to run the store, first-party analytics (no Google or Facebook trackers) to improve it, and — only with your OK — marketing features like cart reminders and notifications.")}{" "}<Link href="/info/privacy">{t("Privacy policy")}</Link></p>
      {customize && <div style={{ display: "grid", gap: 6, margin: "0 0 10px" }}>
        <label><input type="checkbox" checked disabled />{" "}{t("Necessary (always on)")}</label>
        <label><input type="checkbox" checked={choice.analytics} onChange={(event) => setChoice({ ...choice, analytics: event.target.checked })} />{" "}{t("Analytics (visits, sources, conversions)")}</label>
        <label><input type="checkbox" checked={choice.marketing} onChange={(event) => setChoice({ ...choice, marketing: event.target.checked })} />{" "}{t("Marketing (offers, notifications prompts)")}</label>
      </div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {customize
          ? <button type="button" className="button-primary" onClick={() => choose(choice.analytics, choice.marketing)}>{t("Save choices")}</button>
          : <button type="button" className="button-primary" onClick={() => choose(true, true)}>{t("Accept all")}</button>}
        <button type="button" className="button-outline" onClick={() => choose(false, false)}>{t("Necessary only")}</button>
        {!customize && <button type="button" className="button-link" onClick={() => setCustomize(true)}>{t("Customize")}</button>}
      </div>
    </aside>}
  </>;
}
