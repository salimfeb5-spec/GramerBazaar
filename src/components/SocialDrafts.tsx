"use client";

import Image from "next/image";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatCurrency } from "@/lib/currency";
import { useI18n } from "@/components/I18nProvider";

export type DraftTemplateOption = { id: string; name: string; kind: "POST" | "PRODUCT" | "SALE"; platform: "ANY" | "FACEBOOK_PAGE" | "INSTAGRAM" };
export type DraftAccountOption = { id: string; name: string; platform: "FACEBOOK_PAGE" | "INSTAGRAM" | "X" };
export type DraftView = {
  id: string; caption: string; status: string; mediaUrls: string[]; createdAt: string; lastError: string | null;
  account: { name: string; platform: "FACEBOOK_PAGE" | "INSTAGRAM" | "X" };
  template: { name: string } | null; product: { name: string } | null;
  freshness: { status: "FRESH" | "STALE" | "UNAVAILABLE"; reason?: string };
  captionProblems: string[];
};
type ProductOption = { id: string; name: string; price?: number; salePrice?: number | null; eligible: boolean; reason?: string };
type Outcome = { accountId: string; postId?: string; errors: string[]; warnings: string[] };

const platformLabel = { FACEBOOK_PAGE: "Facebook", INSTAGRAM: "Instagram", X: "X" } as const;

async function send(url: string, method: string, body?: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok && !(typeof data === "object" && data !== null && "outcomes" in data)) throw new Error(typeof data === "object" && data !== null && "error" in data ? String(data.error) : "The request failed.");
  return data;
}

export function SocialDrafts({ templates, accounts, drafts }: { templates: DraftTemplateOption[]; accounts: DraftAccountOption[]; drafts: DraftView[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? "");
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [productId, setProductId] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const template = templates.find((candidate) => candidate.id === templateId);

  async function run(action: () => Promise<string | void>) {
    setBusy(true); setMessage(""); setError("");
    try {
      const done = await action();
      if (done) setMessage(done);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The request failed.");
    } finally { setBusy(false); }
  }

  const money = (value: number | null | undefined) => value === null || value === undefined ? "" : `${t.money(Number(value))}`;

  return <>
    <section className="form-card">
      <h2>{t("New draft")}</h2>
      <p className="notice">{t("Drafts are not sent to Meta until they are submitted, approved and published from the approval queue.")}</p>
      {templates.length === 0 && <p>{t("Create a template first.")}</p>}
      {accounts.length === 0 && <p>{t("No healthy social accounts. Connect Meta first.")}</p>}
      <form onSubmit={(event) => { event.preventDefault(); void run(async () => {
        const data = await send("/api/admin/social/drafts", "POST", { templateId, accountIds, ...(productId ? { productId } : {}) }) as { outcomes: Outcome[] };
        setOutcomes(data.outcomes);
        const created = data.outcomes.filter((outcome) => outcome.postId).length;
        return created ? `${created} draft${created === 1 ? "" : "s"} created.` : undefined;
      }); }}>
        <div className="form-field"><label htmlFor="draft-template">{t("Template")}</label>
          <select id="draft-template" value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
            {templates.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.kind === "SALE" ? t("sale") : item.kind === "PRODUCT" ? t("product") : t("general")})</option>)}
          </select></div>
        {template && template.kind !== "POST" && <div className="form-field">
          <label htmlFor="draft-search">{t("Product")}</label>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input id="draft-search" placeholder={t("Search products")} value={query} onChange={(event) => setQuery(event.target.value)} />
            <button type="button" className="button-outline" onClick={() => void run(async () => { const data = await send(`/api/admin/social/products?q=${encodeURIComponent(query)}`, "GET") as { products: ProductOption[] }; setProducts(data.products); })}>{t("Search")}</button>
          </div>
          <select aria-label={t("Product")} required value={productId} onChange={(event) => setProductId(event.target.value)}>
            <option value="">{t("Select a product")}</option>
            {products.map((product) => <option key={product.id} value={product.id} disabled={!product.eligible || (template.kind === "SALE" && !product.salePrice)}>
              {product.name} {product.eligible ? `${money(product.salePrice ?? product.price)}${product.salePrice ? " (sale)" : ""}` : `(${product.reason})`}
            </option>)}
          </select>
        </div>}
        <fieldset><legend>{t("Accounts")}</legend>
          {accounts.map((account) => <label key={account.id} style={{ display: "block" }}>
            <input type="checkbox" checked={accountIds.includes(account.id)} disabled={Boolean(template && template.platform !== "ANY" && template.platform !== account.platform)}
              onChange={(event) => setAccountIds(event.target.checked ? [...accountIds, account.id] : accountIds.filter((id) => id !== account.id))} /> {account.name} · {t(platformLabel[account.platform])}
          </label>)}
        </fieldset>
        <button className="button" disabled={busy || !templateId || accountIds.length === 0}>{t("Create drafts")}</button>
      </form>
      {outcomes.filter((outcome) => outcome.errors.length || outcome.warnings.length).map((outcome) => <p key={outcome.accountId} role={outcome.errors.length ? "alert" : "status"} className={outcome.errors.length ? "notice" : undefined}>
        {accounts.find((account) => account.id === outcome.accountId)?.name ?? t("Account")}: {[...outcome.errors, ...outcome.warnings].join(" ")}
      </p>)}
    </section>

    <section className="form-card">
      <h2>{t("Drafts")}</h2>
      {drafts.length === 0 && <p>{t("No drafts yet.")}</p>}
      {drafts.map((draft) => {
        const editable = draft.status === "DRAFT";
        const caption = edits[draft.id] ?? draft.caption;
        return <div key={draft.id} style={{ borderTop: "1px solid #ddd", padding: "12px 0" }}>
          <strong>{t(platformLabel[draft.account.platform])} · {draft.account.name}</strong> · {draft.status === "DRAFT" ? t("Draft") : t("Cancelled")}
          {draft.product && <> · {draft.product.name}</>}{draft.template && <> · {draft.template.name}</>}
          {draft.freshness.status !== "FRESH" && <p role="alert" className="notice">{t.status(draft.freshness.reason)}</p>}
          {draft.captionProblems.map((problem) => <p key={problem} role="alert" className="notice">{problem}</p>)}
          {draft.mediaUrls[0] && <Image src={draft.mediaUrls[0]} alt={t("Social image preview")} width={240} height={240} unoptimized style={{ width: "100%", maxWidth: 240, height: "auto", display: "block", margin: "8px 0" }} />}
          <textarea aria-label={t("Caption")} rows={6} style={{ width: "100%" }} value={caption} disabled={!editable} onChange={(event) => setEdits({ ...edits, [draft.id]: event.target.value })} />
          {editable && <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button className="button" disabled={busy || caption !== draft.caption || draft.freshness.status !== "FRESH" || draft.captionProblems.length > 0} onClick={() => void run(async () => { await send(`/api/admin/social/posts/${draft.id}`, "POST", { action: "submit" }); return "Submitted for approval."; })}>{t("Submit for approval")}</button>
            <button className="button-outline" disabled={busy || caption === draft.caption} onClick={() => void run(async () => { await send(`/api/admin/social/drafts/${draft.id}`, "PATCH", { caption }); return "Caption saved."; })}>{t("Save caption")}</button>
            <button className="button-outline" disabled={busy} onClick={() => { if (window.confirm(t("Cancel this draft?"))) void run(async () => { await send(`/api/admin/social/drafts/${draft.id}`, "DELETE"); }); }}>{t("Cancel draft")}</button>
          </div>}
        </div>;
      })}
    </section>
    {message && <p role="status">{t(message)}</p>}
    {error && <p role="alert" className="notice">{t(error)}</p>}
  </>;
}
