"use client";

import { signIn } from "next-auth/react";
import { useState } from "react";
import { useI18n } from "@/components/I18nProvider";

export function FacebookAccountLink({ linked, enabled, returnTo }: { linked: boolean; enabled: boolean; returnTo: string }) {
  const { t } = useI18n();
  const [error, setError] = useState("");

  async function connect() {
    setError("");
    try {
      await signIn("facebook", { callbackUrl: returnTo });
    } catch (caught) {
      console.error("Facebook account linking failed.", caught);
      setError(t("Facebook could not be connected. Please try again."));
    }
  }

  return <section className="portal-card" style={{ marginTop: 24 }}>
    <h2>{t("Facebook sign-in")}</h2>
    {linked ? <p>{t("Facebook is connected to this account.")}</p> : enabled
      ? <><p>{t("Connect Facebook while signed in to use it with this account.")}</p><button className="button-outline" type="button" onClick={connect}>{t("Connect Facebook")}</button></>
      : <p>{t("Facebook sign-in is currently unavailable.")}</p>}
    {error && <p className="form-error" role="alert">{t(error)}</p>}
  </section>;
}
