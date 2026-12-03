"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import type { AIProviderConfiguration, AIProviderName } from "@/lib/ai-provider";
import { useI18n } from "@/components/I18nProvider";

export function AdminAISettings({ initialSettings }: { initialSettings: AIProviderConfiguration }) {
  const { t } = useI18n();
  const router = useRouter();
  const [provider, setProvider] = useState<AIProviderName>(initialSettings.provider);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const configured = provider === "openai" ? initialSettings.openaiConfigured : initialSettings.azureOpenAIConfigured;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/ai", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "AI settings could not be saved.");
      setMessage(t("AI provider preference saved."));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "AI settings could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="portal-card" style={{ maxWidth: 720 }}>
    <h2>{t("Shopping assistant provider")}</h2>
    <p>{t("Select the provider used for AI search, recommendations, comparisons, gifts, categories, and smart autocomplete. Provider keys stay on the server and are configured through environment variables.")}</p>
    <form onSubmit={save}>
      <div className="form-field">
        <label htmlFor="ai-provider">{t("AI provider")}</label>
        <select id="ai-provider" value={provider} onChange={(event) => setProvider(event.target.value === "azure-openai" ? "azure-openai" : "openai")}>
          <option value="openai">{t("OpenAI")}</option>
          <option value="azure-openai">{t("Azure OpenAI")}</option>
        </select>
      </div>
      <div className={configured ? "notice" : "form-error"} role={configured ? "status" : "alert"}>
        {configured
          ? `${provider === "openai" ? "OpenAI" : "Azure OpenAI"} credentials are configured.`
          : provider === "openai"
            ? t("OpenAI is not configured. Add OPENAI_API_KEY to the server environment (OPENAI_MODEL is optional). Customers receive a friendly unavailable message until configured.")
            : t("Azure OpenAI is not configured. Add AZURE_OPENAI_API_KEY, AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_DEPLOYMENT, and AZURE_OPENAI_API_VERSION to the server environment.")}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <span className="button-outline" aria-label={`OpenAI ${initialSettings.openaiConfigured ? "configured" : "not configured"}`}>{t("OpenAI:")}{" "}{initialSettings.openaiConfigured ? t("Ready") : t("Needs key")}</span>
        <span className="button-outline" aria-label={`Azure OpenAI ${initialSettings.azureOpenAIConfigured ? "configured" : "not configured"}`}>{t("Azure OpenAI:")}{" "}{initialSettings.azureOpenAIConfigured ? t("Ready") : t("Needs configuration")}</span>
      </div>
      {error && <p role="alert" className="form-error">{t(error)}</p>}
      {message && <p role="status" className="form-success">{t(message)}</p>}
      <button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Save provider")}</button>
    </form>
  </div>;
}
