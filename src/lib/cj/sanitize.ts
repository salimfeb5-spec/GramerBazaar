/**
 * Turns CJ product content into clean GramerBazaar content. Customers must never see CJ: no name,
 * links, URLs, image hosts, supplier contacts, product/variant IDs or warehouse details.
 */
import sanitizeHtml from "sanitize-html";
import { productDescriptionText, sanitizeProductDescription } from "@/lib/rich-text";

/** Anything that would reveal CJ or a supplier to a customer. Used before saving and in tests. */
const TRACE_PATTERNS: Array<[string, RegExp]> = [
  ["cj-name", /\bcj\s*-?\s*drop\s*-?\s*shipping\b|\bcjdropshipping\b|\bcj\s*packet\b|\bcj\s+(?:logistics|warehouse|express|global)\b/i],
  ["cj-domain", /cjdropshipping\.(?:com|cn)|\bcjdrop\b|aliyuncs\.com|cjcdn|cc-west-usa|cf\.cj/i],
  ["cj-sku", /\bCJ[A-Z]{2,}\d{3,}[A-Z0-9-]*\b/],
  ["url", /\bhttps?:\/\/|\bwww\.[a-z0-9-]+\.[a-z]{2,}/i],
  ["email", /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i],
  ["messenger", /\b(?:whats\s*app|wechat|we\s*chat|telegram|skype|qq\s*:|line\s*id)\b/i],
  ["supplier", /\b(?:supplier|factory\s+(?:direct|price|outlet)|wholesale\s+price|contact\s+(?:the\s+)?seller|1688|alibaba|aliexpress)\b/i]
];

export function findCjTraces(text: string, extraIds: string[] = []) {
  const found: string[] = [];
  for (const [name, pattern] of TRACE_PATTERNS) if (pattern.test(text)) found.push(name);
  for (const id of extraIds) if (id && id.length >= 6 && text.toLowerCase().includes(id.toLowerCase())) found.push(`id:${id.slice(0, 8)}…`);
  return found;
}

const SENTENCE_DROP = /(supplier|factory|wholesale|whats\s*app|wechat|we\s*chat|telegram|skype|\bqq\b|contact\s+(?:us|the\s+seller|seller)|cj\s*drop|cjdropshipping|1688|alibaba|aliexpress|dropship)/i;

function scrubText(text: string) {
  return text
    .replace(/\bhttps?:\/\/\S+/gi, "")
    .replace(/\bwww\.[a-z0-9-]+\.[a-z]{2,}\S*/gi, "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "")
    .replace(/\bCJ[A-Z]{2,}\d{3,}[A-Z0-9-]*\b/g, "")
    .replace(/\bcj\s*-?\s*drop\s*-?\s*shipping\b|\bcjdropshipping\b/gi, "")
    .replace(/\+?\d[\d\s().-]{8,}\d/g, "") // phone numbers
    .replace(/[ \t]{2,}/g, " ");
}

/** Product title: no CJ words, SKUs or marketing junk; max 120 characters. */
export function cleanCjTitle(raw: string) {
  const title = scrubText(sanitizeHtml(raw ?? "", { allowedTags: [], allowedAttributes: {} }))
    .replace(/\b(?:cj|dropshipping|drop\s*shipping|wholesale|factory)\b/gi, "")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,;:|/-]+|[\s,;:|/-]+$/g, "")
    .trim();
  if (title.length <= 120) return title;
  const cut = title.slice(0, 120);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), 80)).replace(/[\s,;:|/-]+$/, "");
}

/**
 * Description: removes images (CJ-hosted), links (text kept), scripts/styles, supplier/contact
 * sentences, URLs, emails, phone numbers and CJ references; then runs the store's own sanitizer.
 * Falls back to a simple description from the title if nothing usable remains.
 */
export function cleanCjDescription(raw: string, fallbackTitle: string) {
  const firstPass = sanitizeHtml(raw ?? "", {
    allowedTags: ["p", "br", "ul", "ol", "li", "strong", "b", "em", "i", "h2", "h3", "h4", "table", "thead", "tbody", "tr", "td", "th", "div", "span"],
    allowedAttributes: {},
    exclusiveFilter: (frame) => frame.tag === "img" || frame.tag === "video" || frame.tag === "iframe",
    transformTags: { a: (_tag, attribs) => ({ tagName: "span", attribs: Object.fromEntries(Object.entries(attribs).filter(([key]) => key !== "href")) }), div: "p", h1: "h2" },
    nonTextTags: ["style", "script", "textarea", "option", "noscript"]
  });
  // Drop whole blocks/sentences that talk about suppliers or contact details.
  const blocks = firstPass
    .split(/(<\/(?:p|li|h2|h3|h4|tr)>)/i)
    .reduce<string[]>((acc, part, index, parts) => (index % 2 === 0 ? [...acc, part + (parts[index + 1] ?? "")] : acc), [])
    .map((block) => {
      const text = sanitizeHtml(block, { allowedTags: [], allowedAttributes: {} });
      if (!SENTENCE_DROP.test(text)) return block;
      const kept = text.split(/(?<=[.!?])\s+/).filter((sentence) => !SENTENCE_DROP.test(sentence)).join(" ").trim();
      if (!kept) return "";
      const isListItem = /<li\b/i.test(block);
      // `text` comes from sanitize-html with no tags allowed, so it is already HTML-escaped.
      return isListItem ? `<li>${kept}</li>` : `<p>${kept}</p>`;
    })
    .join("");
  const scrubbed = scrubText(blocks.replace(/&nbsp;/g, " "));
  let html = sanitizeProductDescription(scrubbed);
  const text = productDescriptionText(html).replace(/\s+/g, " ").trim();
  if (text.length < 10 || findCjTraces(html).length) {
    html = sanitizeProductDescription(`<p>${sanitizeHtml(fallbackTitle, { allowedTags: [], allowedAttributes: {} })}.</p>`);
  }
  return html.slice(0, 100_000);
}
