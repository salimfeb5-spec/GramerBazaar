"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Toggle } from "@/components/SocialAutoPost";
import { useI18n } from "@/components/I18nProvider";

type Props = {
  endpoint: string;
  enabled: boolean;
  enabledLabel: string;
  delayDays?: number;
  delayChoices?: number[];
  canTest?: boolean;
};

async function post(endpoint: string, body: unknown) {
  const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data === "object" && data !== null && "error" in data ? String(data.error) : "The request failed.");
  return data as Record<string, unknown>;
}

/** On/off switch, optional "send N days after delivery" choice, Run now and Send test for an email automation. */
export function AutomationControls({ endpoint, enabled, enabledLabel, delayDays, delayChoices, canTest = true }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [days, setDays] = useState(delayDays ?? 1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function run(action: () => Promise<string>) {
    setBusy(true); setMessage(""); setError("");
    try {
      setMessage(await action());
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The request failed.");
    } finally {
      setBusy(false);
    }
  }

  const save = (nextOn: boolean, nextDays: number) => run(async () => {
    await post(endpoint, { action: "settings", enabled: nextOn, ...(delayChoices ? { delayDays: nextDays } : {}) });
    return "Saved.";
  });

  return <section className="form-card mk-settings" aria-label={t("Automation settings")}>
    <Toggle label={`${enabledLabel}: ${on ? t("ON") : t("OFF")}`} checked={on} disabled={busy} onChange={(value) => { setOn(value); void save(value, days); }} />
    {delayChoices && <fieldset className="mk-fieldset mk-inline-choices">
      <legend>{t("Send")}</legend>
      {delayChoices.map((choice) => <label key={choice} className="mk-chip-radio">
        <input type="radio" name="delayDays" value={choice} checked={days === choice} disabled={busy} onChange={() => { setDays(choice); void save(on, choice); }} />
        <span>{t.num(choice)}{" "}{t("day")}{choice === 1 ? "" : "s"}{" "}{t("after delivery")}</span>
      </label>)}
    </fieldset>}
    <div className="mk-card-actions">
      <button type="button" className="button-primary" disabled={busy || !on} onClick={() => void run(async () => {
        const result = await post(endpoint, { action: "run" });
        return `Run finished: ${Number(result.sent ?? 0)} sent, ${Number(result.failed ?? 0)} failed${result.skipped !== undefined ? `, ${Number(result.skipped)} skipped` : ""}.`;
      })}>{t("Run now")}</button>
      {canTest && <button type="button" className="button-outline" disabled={busy} onClick={() => void run(async () => {
        const result = await post(endpoint, { action: "test" });
        return `Test email sent to ${String(result.sent ?? "you")}.`;
      })}>{t("Send test email to me")}</button>}
    </div>
    {message && <p role="status" className="mk-feedback">{t(message)}</p>}
    {error && <p role="alert" className="mk-feedback mk-feedback-error">{t(error)}</p>}
  </section>;
}
