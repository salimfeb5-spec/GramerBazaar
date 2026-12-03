/**
 * Browser-safe helpers shared by the product description editor and the server sanitizer
 * (no sanitize-html import, so the editor bundle stays small).
 */
export const escapeText = (value: string) => value
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

/** True when the stored value already is HTML written by the editor (or pasted HTML). */
export function looksLikeHtml(value: string) {
  return /<\/?(p|br|div|h[1-6]|ul|ol|li|table|tr|td|th|strong|b|em|i|u|span|blockquote)\b[^>]*>/i.test(value);
}

/**
 * Plain text (older listings, typed into a textarea) → HTML that keeps what the vendor typed:
 * blank lines → paragraphs, single line breaks → <br>, "•", "-", "*" lines → bullet list,
 * "1." lines → numbered list, tab-separated lines → a table (first row as header).
 */
export function plainTextToHtml(value: string) {
  const blocks = value.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((block) => block.replace(/^\n+|\n+$/g, "")).filter(Boolean);
  return blocks.map((block) => {
    const lines = block.split("\n");
    const out: string[] = [];
    let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (/^\s*[•\-*·]\s+/.test(line)) {
        const items: string[] = [];
        while (index < lines.length && /^\s*[•\-*·]\s+/.test(lines[index])) items.push(lines[index++].replace(/^\s*[•\-*·]\s+/, ""));
        out.push(`<ul>${items.map((item) => `<li>${escapeText(item)}</li>`).join("")}</ul>`);
      } else if (/^\s*\d+[.)]\s+/.test(line)) {
        const items: string[] = [];
        while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) items.push(lines[index++].replace(/^\s*\d+[.)]\s+/, ""));
        out.push(`<ol>${items.map((item) => `<li>${escapeText(item)}</li>`).join("")}</ol>`);
      } else if (line.includes("\t")) {
        const rows: string[][] = [];
        while (index < lines.length && lines[index].includes("\t")) rows.push(lines[index++].split("\t").map((cell) => cell.trim()));
        const cell = (value: string) => `<td>${escapeText(value)}</td>`;
        // Two columns read as "label → value" (a spec sheet): no header row. Wider tables use the first row as headers.
        if (rows.every((row) => row.length <= 2)) {
          out.push(`<table><tbody>${rows.map((row) => `<tr>${row.map(cell).join("")}</tr>`).join("")}</tbody></table>`);
          continue;
        }
        const [head, ...body] = rows;
        out.push(`<table><thead><tr>${head.map((cell) => `<th>${escapeText(cell)}</th>`).join("")}</tr></thead>${body.length ? `<tbody>${body.map((row) => `<tr>${row.map((cell) => `<td>${escapeText(cell)}</td>`).join("")}</tr>`).join("")}</tbody>` : ""}</table>`);
      } else {
        const paragraph: string[] = [];
        while (index < lines.length && !/^\s*[•\-*·]\s+/.test(lines[index]) && !/^\s*\d+[.)]\s+/.test(lines[index]) && !lines[index].includes("\t")) paragraph.push(escapeText(lines[index++]));
        out.push(`<p>${paragraph.join("<br>")}</p>`);
      }
    }
    return out.join("");
  }).join("");
}

const entities: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&#x27;": "'", "&nbsp;": " " };

/**
 * Description HTML (or legacy plain text) → plain text with line structure kept: blocks and table
 * rows on new lines, cells separated by " | ", list items prefixed with "• ". Contents of script,
 * style and similar elements are dropped. The result is text: escape it wherever it is output.
 */
export function htmlToPlainText(value: string | null | undefined) {
  if (!value) return "";
  if (!looksLikeHtml(value)) return value.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return value
    .replace(/\r\n?|\n/g, " ")
    .replace(/<(script|style|textarea|option|noscript|title|head|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(td|th)>\s*(?=<(td|th)\b)/gi, " | ")
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|caption|table|ul|ol)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/g, (entity) => entities[entity] ?? entity)
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
