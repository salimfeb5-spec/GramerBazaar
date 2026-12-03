"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SafeImage } from "@/components/SafeImage";
import type { AutoPostSettings, AutoPostStrategy } from "@/lib/social-auto-post";
import { MARKET_LOCALE, MARKET_TIMEZONE, MARKET_TIMEZONE_LABEL } from "@/lib/market";
import { useI18n } from "@/components/I18nProvider";
import type { Translate } from "@/lib/i18n/translate";

const strategyOptions: Array<[AutoPostStrategy, string, string]> = [
  ["EVERY_APPROVED", "Every approved product", "Each product is posted once, shortly after you approve it."],
  ["FEATURED", "Featured products only", "Products you mark as Featured (Admin → Products)."],
  ["NEW_VENDOR", "New vendor products only", "Products from vendors who joined in the last 30 days."],
  ["BEST_SELLING", "Best selling products only", "Products with 3+ units sold in the last 30 days."],
  ["ADMIN_SELECTED", "Admin selected products only", "Nothing is automatic; use “Post this product” below."]
];

const delayOptions: Array<[number, string]> = [[0, "Right away"], [15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [120, "2 hours"], [240, "4 hours"], [1440, "24 hours"]];

async function send(url: string, method: string, body?: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data === "object" && data !== null && "error" in data ? String(data.error) : "The request failed.");
  return data;
}

function useAction() {
  const router = useRouter();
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
  const feedback = <>
    {message && <p role="status" className="mk-feedback">{message}</p>}
    {error && <p role="alert" className="mk-feedback mk-feedback-error">{error}</p>}
  </>;
  return { busy, run, feedback };
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean }) {
  return <label className="mk-switch">
    <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    <span className="mk-switch-track" aria-hidden="true"><span className="mk-switch-thumb" /></span>
    <span>{label}</span>
  </label>;
}

export type PlatformCardView = {
  key: "FACEBOOK_PAGE" | "INSTAGRAM" | "X" | "TIKTOK";
  name: string;
  connected: boolean;
  accountId: string | null;
  accountName: string | null;
  enabled: boolean;
  healthy: boolean;
  lastPostAt: string | null;
  problem: string | null;
  connectHref: string | null;
  setupMissing: string | null;
  note: string | null;
};

const when = (t: Translate, value: string | null) => value ? t.date(value, { dateStyle: "medium", timeStyle: "short" }) : t("Never");

export function SocialPlatformCards({ platforms }: { platforms: PlatformCardView[] }) {
  const { t } = useI18n();
  const { busy, run, feedback } = useAction();
  return <section aria-labelledby="platforms-heading">
    <h2 id="platforms-heading">{t("Platforms")}</h2>
    <div className="mk-platform-grid">
      {platforms.map((platform) => <article key={platform.key} className={`mk-platform-card mk-platform-${platform.key.toLowerCase()}`}>
        <header>
          <h3>{platform.name}</h3>
          <span className={`mk-pill ${platform.connected ? (platform.healthy ? "mk-pill-good" : "mk-pill-warn") : "mk-pill-muted"}`}>{platform.connected ? (platform.healthy ? t("Connected") : t("Needs attention")) : t("Not connected")}</span>
        </header>
        <dl className="mk-facts">
          <div><dt>{t("Account / Page")}</dt><dd>{platform.accountName ?? "—"}</dd></div>
          <div><dt>{t("Last post")}</dt><dd>{when(t, platform.lastPostAt)}</dd></div>
          <div><dt>{t("Auto posting")}</dt><dd>{platform.connected ? (platform.enabled ? t("Enabled") : t("Disabled")) : "—"}</dd></div>
        </dl>
        {platform.problem && <p className="mk-card-note mk-card-note-warn">{platform.problem}</p>}
        {platform.note && <p className="mk-card-note">{platform.note}</p>}
        {platform.setupMissing && <p className="mk-card-note">{t("Setup:")}{" "}{platform.setupMissing}</p>}
        <div className="mk-card-actions">
          {platform.accountId && <Toggle
            label={platform.enabled ? t("Enabled") : t("Disabled")}
            checked={platform.enabled}
            disabled={busy || (!platform.healthy && !platform.enabled)}
            onChange={(value) => void run(async () => { await send("/api/admin/social/accounts", "PATCH", { accountId: platform.accountId, isEnabled: value }); return `${platform.name} ${value ? "enabled" : "disabled"}.`; })}
          />}
          {platform.connectHref && <a className={platform.connected ? "button-outline" : "button-primary"} href={platform.connectHref}>{platform.connected ? t("Reconnect") : t("Connect")}</a>}
          {platform.key === "X" && platform.connected && <button type="button" className="button-outline" disabled={busy} onClick={() => { if (window.confirm(t("Disconnect X and delete the stored tokens?"))) void run(async () => { await send("/api/admin/social/x/connection", "DELETE"); return "X disconnected."; }); }}>{t("Disconnect")}</button>}
        </div>
      </article>)}
    </div>
    {feedback}
  </section>;
}

export function SocialAutoPostSettingsForm({ settings, aiConfigured, publishingOn }: { settings: AutoPostSettings; aiConfigured: boolean; publishingOn: boolean }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    enabled: settings.enabled, strategy: settings.strategy, delayMinutes: settings.delayMinutes,
    reviewBeforePosting: settings.reviewBeforePosting, generateCaption: settings.generateCaption,
    bestSellingMinUnits: settings.bestSellingMinUnits, newVendorDays: settings.newVendorDays
  });
  const { busy, run, feedback } = useAction();
  const delayLabel = delayOptions.find(([minutes]) => minutes === form.delayMinutes)?.[1] ?? `${form.delayMinutes} minutes`;
  return <section className="form-card mk-settings" aria-labelledby="auto-post-settings">
    <h2 id="auto-post-settings">{t("Auto Post settings")}</h2>
    <Toggle label={form.enabled ? t("Social Auto Post is ON") : t("Social Auto Post is OFF")} checked={form.enabled} onChange={(enabled) => setForm({ ...form, enabled })} />
    {form.enabled && !publishingOn && <p className="mk-card-note">{t("Saving also switches on social publishing (Admin → Social media).")}</p>}

    <fieldset className="mk-fieldset">
      <legend>{t("Posting strategy")}</legend>
      {strategyOptions.map(([value, label, help]) => <label key={value} className="mk-radio">
        <input type="radio" name="strategy" value={value} checked={form.strategy === value} onChange={() => setForm({ ...form, strategy: value })} />
        <span><strong>{t(label)}</strong><small>{help}</small></span>
      </label>)}
    </fieldset>

    <div className="mk-settings-grid">
      <label>{t("Publish after approval")}<select value={form.delayMinutes} onChange={(event) => setForm({ ...form, delayMinutes: Number(event.target.value) })}>
          {delayOptions.map(([minutes, label]) => <option key={minutes} value={minutes}>{t(label)}</option>)}
        </select>
      </label>
      {form.strategy === "BEST_SELLING" && <label>{t("Best seller: units sold (30 days)")}<input type="number" min={1} max={1000} value={form.bestSellingMinUnits} onChange={(event) => setForm({ ...form, bestSellingMinUnits: Math.max(1, Number(event.target.value) || 1) })} />
      </label>}
      {form.strategy === "NEW_VENDOR" && <label>{t("New vendor: joined within (days)")}<input type="number" min={1} max={365} value={form.newVendorDays} onChange={(event) => setForm({ ...form, newVendorDays: Math.max(1, Number(event.target.value) || 1) })} />
      </label>}
    </div>

    <div className="mk-option-block">
      <Toggle label={t("Review before posting")} checked={form.reviewBeforePosting} onChange={(reviewBeforePosting) => setForm({ ...form, reviewBeforePosting })} />
      <p className="mk-flow">{form.reviewBeforePosting
        ? <>{t("Admin approves product")}{" "}<span aria-hidden="true">→</span>{" "}{t("Marketing Queue")}{" "}<span aria-hidden="true">→</span>{" "}{t("Admin review")}{" "}<span aria-hidden="true">→</span>{" "}{t("Publish")}</>
        : <>{t("Admin approves product")}{" "}<span aria-hidden="true">→</span>{" "}{t("Wait")}{" "}{delayLabel.toLowerCase()} <span aria-hidden="true">→</span>{" "}{t("Auto publish")}</>}</p>
    </div>
    <div className="mk-option-block">
      <Toggle label={t("Generate caption automatically")} checked={form.generateCaption} onChange={(generateCaption) => setForm({ ...form, generateCaption })} />
      <p className="mk-flow">{t("Title, highlights, product link and hashtags.")}{" "}{aiConfigured ? t("Highlights and hashtags are written by AI (Admin → AI) from the product description only.") : t("AI is not configured (Admin → AI), so highlights come from the product description and hashtags from the title and category.")}</p>
    </div>

    <div className="mk-card-actions">
      <button type="button" className="button-primary" disabled={busy} onClick={() => void run(async () => { await send("/api/admin/social/auto-post", "PUT", form); return "Auto Post settings saved."; })}>{t("Save settings")}</button>
      <button type="button" className="button-outline" disabled={busy} onClick={() => void run(async () => {
        const result = await send("/api/admin/social/auto-post/run", "POST") as { autoPost?: { queued?: number }; worker?: { published?: number; failed?: number; deferred?: number; status?: string } };
        return `Run finished: ${result.autoPost?.queued ?? 0} queued, ${result.worker?.published ?? 0} published, ${result.worker?.failed ?? 0} failed, ${result.worker?.deferred ?? 0} waiting${result.worker?.status && result.worker.status !== "OK" ? ` (${result.worker.status.toLowerCase()})` : ""}.`;
      })}>{t("Run now")}</button>
    </div>
    {feedback}
  </section>;
}

export type SelectableProduct = { id: string; name: string; vendor: string | null; image: string | null; featured: boolean; posted: string[] };

export function SocialAutoPostPicker({ products, query }: { products: SelectableProduct[]; query: string }) {
  const { t } = useI18n();
  const { busy, run, feedback } = useAction();
  return <section className="form-card" aria-labelledby="select-heading">
    <h2 id="select-heading">{t("Post a product now")}</h2>
    <p>{t("Admin selected posting: queue any approved product. Each product goes to each platform only once.")}</p>
    <form className="mk-search" action="" method="get">
      <label className="sr-only" htmlFor="auto-post-search">{t("Search approved products")}</label>
      <input id="auto-post-search" name="q" type="search" defaultValue={query} placeholder={t("Search approved products")} />
      <button type="submit" className="button-outline">{t("Search")}</button>
    </form>
    {products.length === 0 ? <p>{t("No approved products found.")}</p> : <ul className="mk-product-list">
      {products.map((product) => <li key={product.id}>
        <SafeImage src={product.image} alt="" width={48} height={48} className="mk-thumb" />
        <span className="mk-product-text"><strong>{product.name}</strong><small>{product.vendor ?? t("GramerBazaar")}{product.featured ? t(" · Featured") : ""}{product.posted.length ? ` · Queued: ${product.posted.join(", ")}` : ""}</small></span>
        <button type="button" className="button-outline" disabled={busy} onClick={() => void run(async () => {
          const result = await send("/api/admin/social/auto-post/queue", "POST", { productId: product.id }) as { queued: number; outcomes: Array<{ platform: string; result: string; reason?: string }> };
          const skipped = result.outcomes.filter((outcome) => outcome.result === "SKIPPED");
          return `${product.name}: ${result.queued} post(s) queued${skipped.length ? `; skipped ${skipped.map((outcome) => `${outcome.platform} (${outcome.reason ?? "not eligible"})`).join(", ")}` : ""}${result.outcomes.some((outcome) => outcome.result === "EXISTS") ? "; already posted on some platforms" : ""}.`;
        })}>{t("Post this product")}</button>
      </li>)}
    </ul>}
    {feedback}
  </section>;
}

export type QueueRow = {
  id: string; productName: string; productHref: string | null; image: string | null; vendor: string; platform: string; status: string;
  scheduledAt: string | null; publishedAt: string | null; permalink: string | null; caption: string; lastError: string | null; attempts: number; nextAttemptAt: string | null;
};

const statusLabel: Record<string, string> = {
  PENDING_APPROVAL: "Needs review", APPROVED: "Approved", SCHEDULED: "Scheduled", PUBLISHING: "Publishing", PUBLISHED: "Published",
  FAILED: "Failed", UNKNOWN: "Unconfirmed", REJECTED: "Rejected", CANCELLED: "Cancelled", DRAFT: "Needs re-approval"
};
const statusTone = (status: string) => status === "PUBLISHED" ? "mk-pill-good" : status === "FAILED" || status === "UNKNOWN" ? "mk-pill-bad" : status === "PENDING_APPROVAL" || status === "DRAFT" ? "mk-pill-warn" : "mk-pill-muted";

export function SocialAutoPostQueue({ rows, empty }: { rows: QueueRow[]; empty: string }) {
  const { t } = useI18n();
  const { busy, run, feedback } = useAction();
  const act = (row: QueueRow, body: Record<string, unknown>, done: string) => run(async () => {
    const result = await send(`/api/admin/social/auto-post/posts/${row.id}`, "POST", body) as { ok?: boolean; error?: string };
    if (result.ok === false) throw new Error(result.error ?? "The action failed.");
    return done;
  });
  if (!rows.length) return <p className="mk-empty">{empty}</p>;
  return <>
    {feedback}
    <div className="mk-table-wrap">
      <table className="mk-table">
        <thead><tr><th scope="col">{t("Product")}</th><th scope="col">{t("Vendor")}</th><th scope="col">{t("Scheduled")}</th><th scope="col">{t("Platform")}</th><th scope="col">{t("Status")}</th><th scope="col"><span className="sr-only">{t("Actions")}</span></th></tr></thead>
        <tbody>
          {rows.map((row) => <tr key={row.id}>
            <td data-label="Product">
              <span className="mk-product-cell">
                <SafeImage src={row.image} alt="" width={40} height={40} className="mk-thumb" />
                <span>{row.productHref ? <a href={row.productHref} target="_blank" rel="noreferrer">{row.productName}</a> : row.productName}
                  <details className="mk-caption"><summary>{t("Caption")}</summary><pre>{row.caption}</pre></details>
                </span>
              </span>
            </td>
            <td data-label="Vendor">{row.vendor}</td>
            <td data-label="Scheduled">{row.status === "PUBLISHED" ? <>{t("Posted")}{" "}{when(t, row.publishedAt)}</> : row.scheduledAt ? when(t, row.scheduledAt) : row.status === "PENDING_APPROVAL" || row.status === "DRAFT" ? t("After review") : "—"}
              {row.nextAttemptAt && row.status === "FAILED" && <small className="mk-sub">{t("Retry")}{" "}{when(t, row.nextAttemptAt)}</small>}</td>
            <td data-label="Platform">{t.status(row.platform)}</td>
            <td data-label="Status"><span className={`mk-pill ${statusTone(row.status)}`}>{statusLabel[row.status] ?? row.status}</span>
              {row.lastError && row.status !== "PUBLISHED" && <small className="mk-sub mk-error-text">{row.lastError}{row.attempts ? ` (attempt ${row.attempts})` : ""}</small>}
              {row.permalink && <small className="mk-sub"><a href={row.permalink} target="_blank" rel="noreferrer">{t("View post")}</a></small>}</td>
            <td data-label="Actions" className="mk-actions-cell">
              {row.status === "DRAFT" && <button type="button" className="button-primary" disabled={busy} onClick={() => void act(row, { action: "approve" }, "Approved again and scheduled.")}>{t("Approve again")}</button>}
              {row.status === "PENDING_APPROVAL" && <>
                <button type="button" className="button-primary" disabled={busy} onClick={() => void act(row, { action: "approve" }, "Approved and scheduled.")}>{t("Approve")}</button>
                <button type="button" className="button-outline" disabled={busy} onClick={() => void act(row, { action: "publish" }, "Published.")}>{t("Publish now")}</button>
                <button type="button" className="button-outline" disabled={busy} onClick={() => { const reason = window.prompt("Why reject this post?"); if (reason) void act(row, { action: "reject", reason }, "Rejected."); }}>{t("Reject")}</button>
              </>}
              {(row.status === "SCHEDULED" || row.status === "APPROVED") && <button type="button" className="button-outline" disabled={busy} onClick={() => void act(row, { action: "publish" }, "Published.")}>{t("Publish now")}</button>}
              {row.status === "FAILED" && <button type="button" className="button-primary" disabled={busy} onClick={() => void act(row, { action: "retry" }, "Retried.")}>{t("Retry now")}</button>}
              {row.status === "UNKNOWN" && <button type="button" className="button-outline" disabled={busy} onClick={() => { if (window.confirm(t("Only retry if you checked the account and the post is NOT there."))) void act(row, { action: "retry", confirmNotPosted: true }, "Retried."); }}>{t("Not posted — retry")}</button>}
              {["DRAFT", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "FAILED", "UNKNOWN"].includes(row.status) && <button type="button" className="button-outline" disabled={busy} onClick={() => { if (window.confirm(t("Cancel this post? The product will not be auto-posted to this platform again."))) void act(row, { action: "cancel" }, "Cancelled."); }}>{t("Cancel")}</button>}
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </>;
}
