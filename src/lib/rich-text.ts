/**
 * Product descriptions: formatted HTML written in the vendor's rich-text editor.
 *
 * Stored descriptions are sanitized HTML. Only safe formatting survives: paragraphs, line breaks,
 * headings, bold/italic/underline, ordered and bullet lists, tables (with colspan/rowspan), quotes,
 * horizontal rules and text alignment (left/center/right/justify). Scripts, links, images, iframes,
 * event handlers, classes and every other style are removed. Older plain-text descriptions are
 * converted to paragraphs and lists, so they render with their line breaks preserved.
 *
 * The same sanitizer runs when a description is saved and again when it is rendered, so the editor
 * (which shows the saved HTML) and the public product page always show the same formatting.
 */
import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { htmlToPlainText, looksLikeHtml, plainTextToHtml } from "@/lib/rich-text-plain";

export { htmlToPlainText, looksLikeHtml, plainTextToHtml };

export const DESCRIPTION_MIN_TEXT = 10;
export const DESCRIPTION_MAX_TEXT = 10000;
export const DESCRIPTION_MAX_HTML = 100000;

const ALIGN = [/^(left|right|center|justify|start|end)$/];

function cleanSpan(value: string | undefined) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= 20 ? String(number) : undefined;
}

function normalizeAttributes(tagName: string, attribs: sanitizeHtml.Attributes) {
  const next: sanitizeHtml.Attributes = { ...attribs };
  const align = attribs.align?.toLowerCase();
  if (align && !/text-align/i.test(attribs.style ?? "")) next.style = `${attribs.style ? `${attribs.style};` : ""}text-align:${align}`;
  delete next.align;
  for (const span of ["colspan", "rowspan"] as const) {
    if (span in next) {
      const value = cleanSpan(next[span]);
      if (value) next[span] = value;
      else delete next[span];
    }
  }
  return { tagName, attribs: next };
}

const options: sanitizeHtml.IOptions = {
  allowedTags: [
    "p", "br", "h2", "h3", "h4", "strong", "em", "u", "s", "sub", "sup", "span",
    "ul", "ol", "li", "blockquote", "hr", "div",
    "table", "caption", "colgroup", "col", "thead", "tbody", "tfoot", "tr", "th", "td"
  ],
  allowedAttributes: {
    p: ["style"], div: ["style"], h2: ["style"], h3: ["style"], h4: ["style"], li: ["style"], blockquote: ["style"],
    th: ["style", "colspan", "rowspan", "scope"],
    td: ["style", "colspan", "rowspan"],
    ol: ["start"],
    col: ["span"],
    colgroup: ["span"]
  },
  allowedStyles: { "*": { "text-align": ALIGN } },
  // Word / Google Docs / browser markup mapped onto the allowed set.
  transformTags: {
    h1: "h2",
    h5: "h4",
    h6: "h4",
    b: "strong",
    i: "em",
    strike: "s",
    del: "s",
    ins: "u",
    font: "span",
    section: "div",
    article: "div",
    pre: "p",
    // Legacy align="center" attribute → style; table spans limited to 1–20.
    ...Object.fromEntries(["p", "div", "h2", "h3", "h4", "td", "th"].map((tag) => [tag, (tagName: string, attribs: sanitizeHtml.Attributes) => normalizeAttributes(tagName, attribs)]))
  },
  // Text inside these is dropped entirely (not shown as text).
  nonTextTags: ["script", "style", "textarea", "option", "noscript", "title", "head"],
  allowedSchemes: [],
  allowProtocolRelative: false,
  parseStyleAttributes: true
};

const TEXT_BLOCKS = new Set(["p", "h2", "h3", "h4"]);
const BLOCKS = new Set(["p", "h2", "h3", "h4", "ul", "ol", "table", "div", "blockquote", "hr"]);
const VOID_TAGS = new Set(["br", "hr", "col"]);

/**
 * Headings and paragraphs cannot contain block elements, but browsers' contentEditable can produce
 * `<h2><p>…</p><table>…</table></h2>` (e.g. pasting into an empty heading), which then renders every
 * paragraph as a heading. Like the HTML parser does for `<p>`, close the heading/paragraph before
 * the block starts and drop its now-orphaned closing tag. Input must be well-formed (sanitized).
 */
export function repairBlockNesting(html: string) {
  const stack: { tag: string; closed: boolean }[] = [];
  return html.split(/(<\/?[a-z][a-z0-9]*\b[^>]*>)/i).map((token) => {
    const match = /^<(\/?)([a-z][a-z0-9]*)\b[^>]*?(\/?)>$/i.exec(token);
    if (!match) return token;
    const [, closing, rawTag, selfClosing] = match;
    const tag = rawTag.toLowerCase();
    if (closing) {
      const index = stack.map((entry) => entry.tag).lastIndexOf(tag);
      if (index < 0) return "";
      const [entry] = stack.splice(index).slice(0, 1);
      return entry.closed ? "" : token;
    }
    let prefix = "";
    if (BLOCKS.has(tag)) {
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        const entry = stack[index];
        if (!TEXT_BLOCKS.has(entry.tag)) break;
        if (!entry.closed) {
          prefix = `</${entry.tag}>` + prefix;
          entry.closed = true;
        }
      }
    }
    if (!VOID_TAGS.has(tag) && !selfClosing) stack.push({ tag, closed: false });
    return prefix + token;
  }).join("");
}

/** Safe HTML for storage and rendering. Accepts editor HTML, pasted HTML or legacy plain text. */
export function sanitizeProductDescription(value: string | null | undefined) {
  const input = (value ?? "").trim();
  if (!input) return "";
  const html = looksLikeHtml(input) ? input : plainTextToHtml(input);
  return repairBlockNesting(sanitizeHtml(html, options))
    // Headings/paragraphs emptied by the repair above.
    .replace(/<(h[2-4])(\s[^>]*)?>\s*<\/\1>/g, "")
    // Empty alignment styles (e.g. "style=\"\"").
    .replace(/\sstyle=""/g, "")
    // Collapse runs of empty paragraphs the editor can leave behind.
    .replace(/(<p>(\s|&nbsp;|<br \/>)*<\/p>){2,}/g, "<p><br /></p>")
    .trim();
}

/** Rendered HTML: sanitized, with tables wrapped so they scroll sideways on phones. */
export function productDescriptionHtml(value: string | null | undefined) {
  return sanitizeProductDescription(value)
    .replace(/<table\b/g, "<div class=\"rich-table\"><table")
    .replace(/<\/table>/g, "</table></div>");
}

/**
 * Plain text of a description: for search, meta descriptions, structured data, share text, the AI
 * assistant, feeds and content moderation. Keeps line structure (blocks and rows on new lines,
 * table cells separated by " | ").
 */
export function productDescriptionText(value: string | null | undefined) {
  if (!value) return "";
  return looksLikeHtml(value) ? htmlToPlainText(sanitizeProductDescription(value)) : htmlToPlainText(value);
}

/**
 * Short summary for the top of the product page and meta descriptions: the text of the paragraphs
 * (headings, lists and tables left out so "Specifications" or table cells don't run into the prose).
 * Falls back to the full text when the description has no paragraphs.
 */
export function productDescriptionSummary(value: string | null | undefined) {
  if (!value) return "";
  if (!looksLikeHtml(value)) return productDescriptionText(value).replace(/\s+/g, " ").trim();
  const html = sanitizeProductDescription(value);
  const paragraphs = Array.from(html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g), (match) => htmlToPlainText(`<p>${match[1]}</p>`).replace(/\s+/g, " ").trim()).filter(Boolean);
  return (paragraphs.length ? paragraphs.join(" ") : productDescriptionText(html)).replace(/\s+/g, " ").trim();
}

/**
 * Form field for a product description: accepts editor HTML or plain text, stores sanitized HTML,
 * and counts the 10–10,000 character limits on the visible text (not on markup).
 */
export const productDescriptionSchema = z.string()
  .max(DESCRIPTION_MAX_HTML, "Description is too long.")
  .transform((value) => sanitizeProductDescription(value))
  .refine((html) => productDescriptionText(html).replace(/\s+/g, " ").length >= DESCRIPTION_MIN_TEXT, `Description must be at least ${DESCRIPTION_MIN_TEXT} characters.`)
  .refine((html) => productDescriptionText(html).replace(/\s+/g, " ").length <= DESCRIPTION_MAX_TEXT, `Description can be up to ${DESCRIPTION_MAX_TEXT.toLocaleString("en-US")} characters.`);
