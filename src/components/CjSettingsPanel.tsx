"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { CJ_MARKUP_PRESETS, cjSellingPrice } from "@/lib/cj/pricing";
import { useI18n } from "@/components/I18nProvider";

type Props = {
  status: string;
  hasApiKey: boolean;
  apiKeyLast4: string | null;
  encryptionConfigured: boolean;
  disabledByEnv: boolean;
  enabled: boolean;
  markupPercent: number;
  usdToBdtRate: number;
  processingDaysMin: number;
  processingDaysMax: number;
};

async function send(url: string, method: string, body?: unknown) {
  const response = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || payload?.ok === false) throw new Error(typeof payload?.error === "string" ? payload.error : `Request failed (${response.status}).`);
  return payload ?? {};
}

export function CjSettingsPanel(props: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [preset, setPreset] = useState<string>(CJ_MARKUP_PRESETS.includes(props.markupPercent as (typeof CJ_MARKUP_PRESETS)[number]) ? String(props.markupPercent) : "custom");
  const [customMarkup, setCustomMarkup] = useState(String(props.markupPercent));
  const markup = preset === "custom" ? Number(customMarkup) : Number(preset);
  const connected = props.status === "CONNECTED";

  async function run(label: string, action: () => Promise<string>) {
    setBusy(label);
    setMessage("");
    setError("");
    try {
      setMessage(await action());
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const apiKey = String(new FormData(form).get("apiKey") ?? "");
    void run("connect", async () => {
      await send("/api/admin/cj/connection", "POST", { apiKey });
      form.reset();
      return "Connected to CJ. The API key and tokens are stored encrypted.";
    });
  }

  const example = Number.isFinite(markup) && markup >= 0 ? cjSellingPrice(20, 0, Math.round(markup * 100) / 100) : null;
  const [rate, setRate] = useState(String(props.usdToBdtRate));
  const [processingMin, setProcessingMin] = useState(String(props.processingDaysMin));
  const [processingMax, setProcessingMax] = useState(String(props.processingDaysMax));

  return <div style={{ display: "grid", gap: 20 }}>
    {message && <p className="notice" role="status">{t(message)}</p>}
    {error && <p className="form-error" role="alert">{t(error)}</p>}

    <section className="form-card" style={{ width: "100%", margin: 0 }} aria-labelledby="cj-connection-title">
      <h2 id="cj-connection-title">{t("Connection")}</h2>
      {!props.encryptionConfigured && <p className="form-error" role="alert">{t("CJ_TOKEN_ENCRYPTION_KEY is not set on the server. Add it in Vercel → Environment Variables and redeploy before connecting.")}</p>}
      {props.disabledByEnv && <p className="notice">{t("CJ is disabled on the server (CJ_INTEGRATION_ENABLED=false).")}</p>}
      <p>{t("Status:")}{" "}<strong>{t.status(props.status)}</strong>{props.hasApiKey && props.apiKeyLast4 ? <>{" "}{t("· API key ••••")}{props.apiKeyLast4}</> : null}</p>
      <form onSubmit={connect} style={{ display: "grid", gap: 10 }}>
        <div className="form-field">
          <label htmlFor="cj-api-key">{props.hasApiKey ? t("Replace CJ API key") : t("CJ API key")}</label>
          <input id="cj-api-key" name="apiKey" type="password" autoComplete="off" spellCheck={false} minLength={10} maxLength={200} required placeholder={t("Paste from CJ → My CJ → Authorization → API")} />
          <small>{t("Write-only: the key is encrypted on the server and never shown again (only its last 4 characters).")}</small>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button className="button-primary" disabled={busy !== null || !props.encryptionConfigured}>{busy === "connect" ? t("Connecting…") : props.hasApiKey ? t("Save key & reconnect") : t("Connect")}</button>
          <button type="button" className="button-outline" disabled={busy !== null || !props.hasApiKey} onClick={() => run("test", async () => {
            const result = await send("/api/admin/cj/connection/test", "POST") as { latencyMs?: number; refreshed?: boolean };
            return `Connection OK (${result.latencyMs ?? "?"} ms${result.refreshed ? ", token refreshed" : ""}).`;
          })}>{busy === "test" ? t("Testing…") : t("Test Connection")}</button>
          <button type="button" className="button-outline" disabled={busy !== null || !props.hasApiKey} onClick={() => {
            if (!window.confirm(t("Disconnect CJ? This deletes the stored API key and tokens and switches the CJ module off."))) return;
            void run("disconnect", async () => {
              await send("/api/admin/cj/connection", "DELETE");
              return "Disconnected. Stored CJ credentials were deleted.";
            });
          }}>{busy === "disconnect" ? t("Disconnecting…") : t("Disconnect")}</button>
        </div>
      </form>
    </section>

    <section className="form-card" style={{ width: "100%", margin: 0 }} aria-labelledby="cj-settings-title">
      <h2 id="cj-settings-title">{t("Module & pricing")}</h2>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={props.enabled} disabled={busy !== null || (!props.enabled && !connected) || props.disabledByEnv} onChange={(event) => {
          const enabled = event.target.checked;
          void run("enable", async () => {
            await send("/api/admin/cj/settings", "PATCH", { enabled });
            return enabled ? "CJ module enabled." : "CJ module disabled.";
          });
        }} />
        <span><strong>{t("Enable CJ module")}</strong> {!connected && !props.enabled ? t("(connect and test first)") : null}</span>
      </label>

      <div className="form-field" style={{ marginTop: 16 }}>
        <label htmlFor="cj-markup">{t("Markup on CJ products")}</label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select id="cj-markup" value={preset} onChange={(event) => setPreset(event.target.value)}>
            {CJ_MARKUP_PRESETS.map((value) => <option key={value} value={value}>{t.num(value)}%{value === 40 ? t(" (default)") : ""}</option>)}
            <option value="custom">{t("Custom")}</option>
          </select>
          {preset === "custom" && <input aria-label={t("Custom markup percent")} type="number" min="0" max="500" step="0.01" value={customMarkup} onChange={(event) => setCustomMarkup(event.target.value)} style={{ width: 110 }} />}
          <button type="button" className="button-primary" disabled={busy !== null || !Number.isFinite(markup)} onClick={() => run("markup", async () => {
            await send("/api/admin/cj/settings", "PATCH", { markupPercent: Math.round(markup * 100) / 100 });
            return `Markup saved: ${Math.round(markup * 100) / 100}%. Applies to new imports and the next price sync.`;
          })}>{busy === "markup" ? t("Saving…") : t("Save markup")}</button>
        </div>
        <small>{t("Selling price = CJ product cost × (1 + markup), converted to Taka. Delivery is charged separately per option (Express / Standard / Economy).")}{" "}{example !== null ? `Example: $20 → $${example.toFixed(2)} → ৳${Math.ceil(example * (Number(rate) || 0))}.` : null}</small>
      </div>

      <div className="form-field" style={{ marginTop: 16 }}>
        <label htmlFor="cj-rate">{t("Exchange rate (Taka per 1 USD)")}</label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input id="cj-rate" type="number" min="50" max="500" step="0.01" value={rate} onChange={(event) => setRate(event.target.value)} style={{ width: 120 }} />
          <button type="button" className="button-primary" disabled={busy !== null || !(Number(rate) >= 50)} onClick={() => run("rate", async () => {
            await send("/api/admin/cj/settings", "PATCH", { usdToBdtRate: Math.round(Number(rate) * 10_000) / 10_000 });
            return "Exchange rate saved. It applies to new imports and the next price sync.";
          })}>{busy === "rate" ? t("Saving…") : t("Save rate")}</button>
        </div>
        <small>{t("Product prices and delivery fees are converted from USD with this rate and rounded up to whole Taka. Run a price sync after changing it.")}</small>
      </div>

      <div className="form-field" style={{ marginTop: 16 }}>
        <label htmlFor="cj-processing-min">{t("Supplier processing time (days)")}</label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input id="cj-processing-min" aria-label={t("Minimum processing days")} type="number" min="0" max="30" step="1" value={processingMin} onChange={(event) => setProcessingMin(event.target.value)} style={{ width: 80 }} />
          <span>–</span>
          <input aria-label={t("Maximum processing days")} type="number" min="0" max="30" step="1" value={processingMax} onChange={(event) => setProcessingMax(event.target.value)} style={{ width: 80 }} />
          <button type="button" className="button-primary" disabled={busy !== null} onClick={() => run("processing", async () => {
            await send("/api/admin/cj/settings", "PATCH", { processingDaysMin: Math.round(Number(processingMin)), processingDaysMax: Math.round(Number(processingMax)) });
            return "Processing time saved. It applies to new imports and the next price sync.";
          })}>{busy === "processing" ? t("Saving…") : t("Save")}</button>
        </div>
        <small>{t("Added to the delivery time when customers see their estimated arrival date.")}</small>
      </div>

      <fieldset style={{ marginTop: 16, border: 0, padding: 0 }}>
        <legend><strong>{t("Phase 1 locks")}</strong></legend>
        <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={false} disabled readOnly />{" "}{t("Auto Approve & Auto Pay CJ orders —")}{" "}<em>{t("OFF (an admin approves and pays every CJ order)")}</em></label>
      </fieldset>
    </section>
  </div>;
}
