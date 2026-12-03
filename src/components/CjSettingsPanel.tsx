"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { CJ_MARKUP_PRESETS, cjSellingPrice } from "@/lib/cj/pricing";

type Props = {
  status: string;
  hasApiKey: boolean;
  apiKeyLast4: string | null;
  encryptionConfigured: boolean;
  disabledByEnv: boolean;
  enabled: boolean;
  markupPercent: number;
};

async function send(url: string, method: string, body?: unknown) {
  const response = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || payload?.ok === false) throw new Error(typeof payload?.error === "string" ? payload.error : `Request failed (${response.status}).`);
  return payload ?? {};
}

export function CjSettingsPanel(props: Props) {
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

  const example = Number.isFinite(markup) && markup >= 0 ? cjSellingPrice(20, 5, Math.round(markup * 100) / 100) : null;

  return <div style={{ display: "grid", gap: 20 }}>
    {message && <p className="notice" role="status">{message}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}

    <section className="form-card" style={{ width: "100%", margin: 0 }} aria-labelledby="cj-connection-title">
      <h2 id="cj-connection-title">Connection</h2>
      {!props.encryptionConfigured && <p className="form-error" role="alert">CJ_TOKEN_ENCRYPTION_KEY is not set on the server. Add it in Vercel → Environment Variables and redeploy before connecting.</p>}
      {props.disabledByEnv && <p className="notice">CJ is disabled on the server (CJ_INTEGRATION_ENABLED=false).</p>}
      <p>Status: <strong>{props.status}</strong>{props.hasApiKey && props.apiKeyLast4 ? <> · API key ••••{props.apiKeyLast4}</> : null}</p>
      <form onSubmit={connect} style={{ display: "grid", gap: 10 }}>
        <div className="form-field">
          <label htmlFor="cj-api-key">{props.hasApiKey ? "Replace CJ API key" : "CJ API key"}</label>
          <input id="cj-api-key" name="apiKey" type="password" autoComplete="off" spellCheck={false} minLength={10} maxLength={200} required placeholder="Paste from CJ → My CJ → Authorization → API" />
          <small>Write-only: the key is encrypted on the server and never shown again (only its last 4 characters).</small>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button className="button-primary" disabled={busy !== null || !props.encryptionConfigured}>{busy === "connect" ? "Connecting…" : props.hasApiKey ? "Save key & reconnect" : "Connect"}</button>
          <button type="button" className="button-outline" disabled={busy !== null || !props.hasApiKey} onClick={() => run("test", async () => {
            const result = await send("/api/admin/cj/connection/test", "POST") as { latencyMs?: number; refreshed?: boolean };
            return `Connection OK (${result.latencyMs ?? "?"} ms${result.refreshed ? ", token refreshed" : ""}).`;
          })}>{busy === "test" ? "Testing…" : "Test Connection"}</button>
          <button type="button" className="button-outline" disabled={busy !== null || !props.hasApiKey} onClick={() => {
            if (!window.confirm("Disconnect CJ? This deletes the stored API key and tokens and switches the CJ module off.")) return;
            void run("disconnect", async () => {
              await send("/api/admin/cj/connection", "DELETE");
              return "Disconnected. Stored CJ credentials were deleted.";
            });
          }}>{busy === "disconnect" ? "Disconnecting…" : "Disconnect"}</button>
        </div>
      </form>
    </section>

    <section className="form-card" style={{ width: "100%", margin: 0 }} aria-labelledby="cj-settings-title">
      <h2 id="cj-settings-title">Module & pricing</h2>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={props.enabled} disabled={busy !== null || (!props.enabled && !connected) || props.disabledByEnv} onChange={(event) => {
          const enabled = event.target.checked;
          void run("enable", async () => {
            await send("/api/admin/cj/settings", "PATCH", { enabled });
            return enabled ? "CJ module enabled." : "CJ module disabled.";
          });
        }} />
        <span><strong>Enable CJ module</strong> {!connected && !props.enabled ? "(connect and test first)" : null}</span>
      </label>

      <div className="form-field" style={{ marginTop: 16 }}>
        <label htmlFor="cj-markup">Markup on CJ products</label>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select id="cj-markup" value={preset} onChange={(event) => setPreset(event.target.value)}>
            {CJ_MARKUP_PRESETS.map((value) => <option key={value} value={value}>{value}%{value === 40 ? " (default)" : ""}</option>)}
            <option value="custom">Custom</option>
          </select>
          {preset === "custom" && <input aria-label="Custom markup percent" type="number" min="0" max="500" step="0.01" value={customMarkup} onChange={(event) => setCustomMarkup(event.target.value)} style={{ width: 110 }} />}
          <button type="button" className="button-primary" disabled={busy !== null || !Number.isFinite(markup)} onClick={() => run("markup", async () => {
            await send("/api/admin/cj/settings", "PATCH", { markupPercent: Math.round(markup * 100) / 100 });
            return `Markup saved: ${Math.round(markup * 100) / 100}%. Applies to new imports and the next price sync.`;
          })}>{busy === "markup" ? "Saving…" : "Save markup"}</button>
        </div>
        <small>Selling price = (CJ product cost + estimated CJ shipping) × (1 + markup). {example !== null ? `Example: ($20 + $5) → $${example.toFixed(2)}.` : null} Admin-only; customers only see the selling price and Free Shipping.</small>
      </div>

      <fieldset style={{ marginTop: 16, border: 0, padding: 0 }}>
        <legend><strong>Phase 1 locks</strong></legend>
        <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={false} disabled readOnly /> Allow non-USA warehouses — <em>OFF (USA warehouses only)</em></label>
        <label style={{ display: "flex", gap: 8 }}><input type="checkbox" checked={false} disabled readOnly /> Auto Approve &amp; Auto Pay CJ orders — <em>OFF (an admin approves and pays every CJ order)</em></label>
      </fieldset>
    </section>
  </div>;
}
