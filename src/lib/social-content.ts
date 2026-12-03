import { createHash } from "node:crypto";
import { evaluateProduct, type MerchantContext, type MerchantProductRow } from "@/lib/google-merchant";
import type { TemplateValues } from "@/lib/social-templates";
import { formatCurrency } from "@/lib/currency";

export type SocialProductContent = {
  productId: string;
  title: string;
  brand: string;
  vendor: string;
  category: string;
  currency: string;
  price: number;
  salePrice: number | null;
  link: string;
  hasStoredImage: boolean;
  priceFingerprint: string;
};

export type SocialContentResult =
  | { eligible: true; content: SocialProductContent; warnings: string[] }
  | { eligible: false; reasons: string[] };

// Prices come from the Merchant Center feed item, so social copy never disagrees with what Google shows.
const amount = (text: string | undefined) => {
  if (!text) return null;
  const value = Number.parseFloat(text);
  return Number.isFinite(value) ? value : null;
};

export function priceFingerprint(price: number, salePrice: number | null, currency: string) {
  return createHash("sha256").update(`${currency}|${price.toFixed(2)}|${salePrice === null ? "" : salePrice.toFixed(2)}`).digest("hex").slice(0, 24);
}

export function buildSocialContent(row: MerchantProductRow, context: MerchantContext): SocialContentResult {
  const reasons: string[] = [];
  if (row.status !== "ACTIVE") reasons.push("The product is not active for sale.");
  if (row.stock <= 0 && !row.productVariants.some((variant) => variant.stock > 0)) reasons.push("The product is out of stock.");
  const evaluation = evaluateProduct(row, context);
  if (evaluation.status !== "EXPORTED") {
    const errors = evaluation.issues.filter((issue) => issue.severity === "error" || evaluation.status === "PENDING");
    reasons.push(...(errors.length ? errors : evaluation.issues).map((issue) => issue.message));
  }
  const item = evaluation.items[0];
  if (!item && !reasons.length) reasons.push("The product has no Merchant Center feed item.");
  if (reasons.length || !item) return { eligible: false, reasons: [...new Set(reasons)] };

  const price = amount(item.price);
  if (price === null || price <= 0) return { eligible: false, reasons: ["The product price is invalid."] };
  const salePrice = amount(item.sale_price);
  const validSale = salePrice !== null && salePrice > 0 && salePrice < price ? salePrice : null;
  return {
    eligible: true,
    warnings: evaluation.issues.filter((issue) => issue.severity === "warning").map((issue) => issue.message),
    content: {
      productId: row.id, title: item.title, brand: item.brand, vendor: row.vendor?.name ?? item.vendor_name ?? item.brand,
      category: row.category.name, currency: item.currency, price, salePrice: validSale, link: item.link,
      hasStoredImage: row.media.some((media) => media.type === "IMAGE"),
      priceFingerprint: priceFingerprint(price, validSale, item.currency)
    }
  };
}

const money = (value: number, currency: string) =>
  formatCurrency(value, currency);

// `link` is the product URL for now; tracking links replace it in the tracking phase.
export function templateValues(content: SocialProductContent, link = content.link): TemplateValues {
  const values: TemplateValues = {
    title: content.title, brand: content.brand, vendor: content.vendor, category: content.category, link,
    price: money(content.salePrice ?? content.price, content.currency)
  };
  if (content.salePrice !== null) {
    values.sale_price = money(content.salePrice, content.currency);
    values.original_price = money(content.price, content.currency);
    values.discount_percent = String(Math.round((1 - content.salePrice / content.price) * 100));
  }
  return values;
}

export type SocialSnapshot = {
  productId: string | null;
  title: string | null;
  currency: string | null;
  price: number | null;
  salePrice: number | null;
  link: string;
  priceFingerprint: string | null;
  templateId: string | null;
  templateVersion: number | null;
  capturedAt: string;
};

export function buildSnapshot(content: SocialProductContent | null, link: string, template: { id: string; version: number } | null, now = new Date()): SocialSnapshot {
  return {
    productId: content?.productId ?? null, title: content?.title ?? null, currency: content?.currency ?? null,
    price: content?.price ?? null, salePrice: content?.salePrice ?? null, link,
    priceFingerprint: content?.priceFingerprint ?? null, templateId: template?.id ?? null, templateVersion: template?.version ?? null,
    capturedAt: now.toISOString()
  };
}

export type Freshness = { status: "FRESH" } | { status: "STALE"; reason: string } | { status: "UNAVAILABLE"; reason: string };

// Price or sale price drift after approval blocks publishing and needs re-approval. Content is never refreshed automatically.
export function checkFreshness(snapshot: Partial<SocialSnapshot> | null, current: SocialContentResult | null): Freshness {
  if (!snapshot?.productId) return { status: "FRESH" };
  if (!current) return { status: "UNAVAILABLE", reason: "The product no longer exists." };
  if (!current.eligible) return { status: "UNAVAILABLE", reason: current.reasons[0] ?? "The product is no longer eligible." };
  if (current.content.priceFingerprint !== snapshot.priceFingerprint) {
    return { status: "STALE", reason: "The product price or sale price changed after this post was drafted. Create a new draft and approve it again." };
  }
  return { status: "FRESH" };
}
