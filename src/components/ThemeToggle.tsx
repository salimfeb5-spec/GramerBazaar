"use client";

import { Moon, Sun } from "lucide-react";
import { useSession } from "next-auth/react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/I18nProvider";

type Theme = "light" | "dark";
const themeKey = "gramerbazaar-theme";

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
}

export function ThemeToggle() {
  const { t } = useI18n();
  const { data: session, status } = useSession();
  const [theme, setTheme] = useState<Theme>("light");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadedAccount, setLoadedAccount] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const currentAccount = useRef<string | undefined>(undefined);

  useEffect(() => {
    currentAccount.current = session?.user?.id;
  }, [session?.user?.id]);

  useEffect(() => {
    let active = true;
    async function load() {
      if (status === "loading") return;
      if (!session?.user?.id) {
        const stored = localStorage.getItem(themeKey);
        const next = stored === "dark" ? "dark" : "light";
        if (active) { setTheme(next); applyTheme(next); }
        return;
      }
      try {
        const response = await fetch("/api/account/theme", { cache: "no-store" });
        if (!response.ok) throw new Error("Could not load your saved theme.");
        const data: unknown = await response.json();
        if (typeof data !== "object" || data === null || !("theme" in data) || (data.theme !== "light" && data.theme !== "dark")) throw new Error("Invalid saved theme.");
        if (active) { setTheme(data.theme); applyTheme(data.theme); setLoadedAccount(session.user.id); setError(""); }
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "Could not load your saved theme.");
      }
    }
    void load();
    return () => { active = false; };
  }, [session?.user?.id, status, retry]);

  async function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    const accountId = session?.user?.id;
    setError("");
    setBusy(true);
    try {
      if (session?.user?.id) {
        const response = await fetch("/api/account/theme", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ theme: next }) });
        if (!response.ok) throw new Error("Could not save your theme. Please try again.");
      } else {
        localStorage.setItem(themeKey, next);
      }
      if (currentAccount.current !== accountId) return;
      applyTheme(next);
      setTheme(next);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save your theme.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="theme-control">
    <button className="header-action theme-toggle" type="button" onClick={toggle} disabled={busy || status === "loading" || Boolean(session?.user?.id && loadedAccount !== session.user.id)} aria-label={theme === "dark" ? t("Switch to light mode") : t("Switch to dark mode")} title={theme === "dark" ? t("Light mode") : t("Dark mode")}>
      {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}<span>{theme === "dark" ? t("Light") : t("Dark")}{" "}{t("mode")}</span>
    </button>
    {error && <span className="theme-error" role="alert">{t(error)} {session?.user?.id && loadedAccount !== session.user.id && <button type="button" onClick={() => setRetry((value) => value + 1)}>{t("Retry")}</button>}</span>}
  </div>;
}
