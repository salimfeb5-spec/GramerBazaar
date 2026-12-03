"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/I18nProvider";

export type TemplateView = { id: string; name: string; kind: "POST" | "PRODUCT" | "SALE"; platform: "ANY" | "FACEBOOK_PAGE" | "INSTAGRAM"; body: string; hashtags: string[]; isActive: boolean; version: number };
type ProductOption = { id: string; name: string; eligible: boolean; reason?: string };
type Preview = { caption: string; warnings: string[]; errors: string[] };

const placeholders = ["title", "price", "sale_price", "original_price", "discount_percent", "brand", "vendor", "category", "link"];
const blank = { name: "", kind: "PRODUCT" as TemplateView["kind"], platform: "ANY" as TemplateView["platform"], body: "", hashtags: "" };

async function send(url: string, method: string, body?: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data === "object" && data !== null && "error" in data ? String(data.error) : "The request failed.");
  return data;
}

export function SocialTemplates({ templates }: { templates: TemplateView[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState(blank);
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [productId, setProductId] = useState("");
  const [preview, setPreview] = useState<{ platform: string; result: Preview } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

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

  const payload = () => ({ name: form.name, kind: form.kind, platform: form.platform, body: form.body, hashtags: form.hashtags.split(/[\s,]+/).filter(Boolean) });

  async function searchProducts() {
    const data = await send(`/api/admin/social/products?q=${encodeURIComponent(query)}`, "GET") as { products: ProductOption[] };
    setProducts(data.products);
  }

  async function showPreview(platform: "FACEBOOK_PAGE" | "INSTAGRAM") {
    const { name: _name, ...rest } = payload();
    void _name;
    const result = await send("/api/admin/social/templates/preview", "POST", { body: rest.body, kind: rest.kind, hashtags: rest.hashtags, platform, ...(productId ? { productId } : {}) }) as Preview;
    setPreview({ platform, result });
  }

  const edit = (template: TemplateView) => {
    setEditing(template.id);
    setForm({ name: template.name, kind: template.kind, platform: template.platform, body: template.body, hashtags: template.hashtags.join(" ") });
    setPreview(null);
  };

  return <>
    <section className="form-card">
      <h2>{editing ? t("Edit template") : t("New template")}</h2>
      <p>{t("Placeholders:")}{" "}{placeholders.map((name) => `{{${name}}}`).join(" ")}{t(". Sale placeholders work in sale templates only. On Instagram,")}{" "}{"{{link}}"}{" "}{t("becomes “Link in bio”.")}</p>
      <form onSubmit={(event) => { event.preventDefault(); void run(async () => {
        await send(editing ? `/api/admin/social/templates/${editing}` : "/api/admin/social/templates", editing ? "PATCH" : "POST", payload());
        setEditing(null); setForm(blank); setPreview(null);
        return "Template saved.";
      }); }}>
        <div className="form-field"><label htmlFor="tpl-name">{t("Name")}</label><input id="tpl-name" required minLength={2} maxLength={80} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></div>
        <div className="form-field"><label htmlFor="tpl-kind">{t("Type")}</label>
          <select id="tpl-kind" value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as TemplateView["kind"] })}>
            <option value="PRODUCT">{t("Product promotion")}</option><option value="SALE">{t("Sale promotion")}</option><option value="POST">{t("General post")}</option>
          </select></div>
        <div className="form-field"><label htmlFor="tpl-platform">{t("Platform")}</label>
          <select id="tpl-platform" value={form.platform} onChange={(event) => setForm({ ...form, platform: event.target.value as TemplateView["platform"] })}>
            <option value="ANY">{t("Facebook and Instagram")}</option><option value="FACEBOOK_PAGE">{t("Facebook only")}</option><option value="INSTAGRAM">{t("Instagram only")}</option>
          </select></div>
        <div className="form-field"><label htmlFor="tpl-body">{t("Body")}</label><textarea id="tpl-body" required rows={6} maxLength={1800} value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} /></div>
        <div className="form-field"><label htmlFor="tpl-tags">{t("Hashtags (space or comma separated)")}</label><input id="tpl-tags" value={form.hashtags} onChange={(event) => setForm({ ...form, hashtags: event.target.value })} /></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="button" disabled={busy}>{editing ? t("Save changes") : t("Create template")}</button>
          {editing && <button type="button" className="button-outline" onClick={() => { setEditing(null); setForm(blank); setPreview(null); }}>{t("Cancel")}</button>}
        </div>
      </form>
      <h3>{t("Preview")}</h3>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input aria-label={t("Search products")} placeholder={t("Search products to preview")} value={query} onChange={(event) => setQuery(event.target.value)} />
        <button type="button" className="button-outline" onClick={() => void run(searchProducts)}>{t("Search")}</button>
        <select aria-label={t("Preview product")} value={productId} onChange={(event) => setProductId(event.target.value)}>
          <option value="">{t("No product")}</option>
          {products.map((product) => <option key={product.id} value={product.id} disabled={!product.eligible}>{product.name}{product.eligible ? "" : ` (${product.reason})`}</option>)}
        </select>
        <button type="button" className="button-outline" disabled={busy || !form.body} onClick={() => void run(() => showPreview("FACEBOOK_PAGE"))}>{t("Preview Facebook")}</button>
        <button type="button" className="button-outline" disabled={busy || !form.body} onClick={() => void run(() => showPreview("INSTAGRAM"))}>{t("Preview Instagram")}</button>
      </div>
      {preview && <div style={{ marginTop: 12 }}>
        <strong>{preview.platform === "INSTAGRAM" ? t("Instagram") : t("Facebook")}{" "}{t("preview")}</strong>
        {preview.result.errors.map((item) => <p key={item} role="alert" className="notice">{item}</p>)}
        {preview.result.warnings.map((item) => <p key={item}>{item}</p>)}
        {preview.result.caption && <pre style={{ whiteSpace: "pre-wrap" }}>{preview.result.caption}</pre>}
      </div>}
    </section>

    <section className="form-card">
      <h2>{t("Templates")}</h2>
      <button className="button-outline" disabled={busy} onClick={() => void run(async () => { const result = await send("/api/admin/social/templates/defaults", "POST") as { created: number }; return `${result.created} default templates added.`; })}>{t("Add default templates")}</button>
      {templates.length === 0 && <p>{t("No templates yet.")}</p>}
      {templates.map((template) => <div key={template.id} style={{ borderTop: "1px solid #ddd", padding: "12px 0" }}>
        <strong>{template.name}</strong> · {template.kind === "PRODUCT" ? t("Product") : template.kind === "SALE" ? t("Sale") : t("General")} · {template.platform === "ANY" ? t("Both platforms") : template.platform === "INSTAGRAM" ? t("Instagram") : t("Facebook")} · v{t.num(template.version)}{template.isActive ? "" : t(" · Inactive")}
        <pre style={{ whiteSpace: "pre-wrap" }}>{template.body}</pre>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="button-outline" onClick={() => edit(template)}>{t("Edit")}</button>
          <button className="button-outline" disabled={busy} onClick={() => void run(async () => { await send(`/api/admin/social/templates/${template.id}`, "PATCH", { isActive: !template.isActive }); })}>{template.isActive ? t("Deactivate") : t("Activate")}</button>
          <button className="button-outline" disabled={busy} onClick={() => { if (window.confirm(t("Delete this template?"))) void run(async () => { await send(`/api/admin/social/templates/${template.id}`, "DELETE"); }); }}>{t("Delete")}</button>
        </div>
      </div>)}
    </section>
    {message && <p role="status">{t(message)}</p>}
    {error && <p role="alert" className="notice">{t(error)}</p>}
  </>;
}
