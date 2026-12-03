"use client";

import { useCallback, useEffect, useId, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Columns3, Heading2, Heading3, Italic, List, ListOrdered,
  Pilcrow, Redo2, RemoveFormatting, Rows3, Table, Trash2, Underline, Undo2
} from "lucide-react";
import { escapeText, looksLikeHtml, plainTextToHtml } from "@/lib/rich-text-plain";
import { useI18n } from "@/components/I18nProvider";

/**
 * Rich-text editor for product descriptions. Writes HTML into a hidden form field (`name`).
 * The content area uses the same `.product-description` styles as the public product page, so what
 * the vendor sees here is what customers see. The server sanitizes the HTML again when saving.
 */

const BLOCK_TAGS: Record<string, string> = { H1: "h2", H2: "h2", H3: "h3", H4: "h4", H5: "h4", H6: "h4", P: "p", DIV: "p", SECTION: "p", ARTICLE: "p", PRE: "p", BLOCKQUOTE: "blockquote" };
const INLINE_TAGS: Record<string, string> = { STRONG: "strong", B: "strong", EM: "em", I: "em", U: "u", INS: "u", S: "s", STRIKE: "s", DEL: "s", SUB: "sub", SUP: "sup" };
const STRUCTURE_TAGS = new Set(["UL", "OL", "LI", "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "CAPTION", "COLGROUP", "COL", "BR", "HR"]);
const DROP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TITLE", "HEAD", "META", "LINK", "IFRAME", "OBJECT", "EMBED", "SVG", "IMG", "VIDEO", "AUDIO", "TEXTAREA", "SELECT", "BUTTON", "INPUT", "TEMPLATE"]);
const BLOCK_ELEMENTS = new Set(["P", "H2", "H3", "H4", "UL", "OL", "TABLE", "BLOCKQUOTE", "HR", "DIV"]);
const ALIGNMENTS = new Set(["left", "right", "center", "justify", "start", "end"]);

function alignmentOf(element: HTMLElement) {
  const fromStyle = element.style?.textAlign?.toLowerCase();
  const fromAttribute = element.getAttribute("align")?.toLowerCase();
  const value = fromStyle || fromAttribute || "";
  return ALIGNMENTS.has(value) ? value : "";
}

/** Pasted HTML (Word, Google Docs, web pages) → the same safe subset the server keeps. */
function cleanPastedHtml(html: string) {
  const source = new DOMParser().parseFromString(html, "text/html");
  const output = document.createElement("div");
  const walk = (node: Node, parent: HTMLElement) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        parent.appendChild(document.createTextNode(child.textContent ?? ""));
        return;
      }
      if (!(child instanceof HTMLElement)) return;
      const tag = child.tagName;
      if (DROP_TAGS.has(tag)) return;
      // Google Docs wraps bold text in <span style="font-weight:700">.
      const weight = child.style?.fontWeight;
      const mapped = BLOCK_TAGS[tag] ?? INLINE_TAGS[tag] ?? (STRUCTURE_TAGS.has(tag) ? tag.toLowerCase() : tag === "SPAN" && (weight === "bold" || Number(weight) >= 600) ? "strong" : null);
      if (!mapped) {
        walk(child, parent);
        return;
      }
      const element = document.createElement(mapped);
      const align = alignmentOf(child);
      if (align && ["p", "h2", "h3", "h4", "blockquote", "td", "th", "li"].includes(mapped)) element.style.textAlign = align;
      for (const span of ["colspan", "rowspan"]) {
        const value = Number(child.getAttribute(span));
        if ((mapped === "td" || mapped === "th") && Number.isInteger(value) && value > 1 && value <= 20) element.setAttribute(span, String(value));
      }
      parent.appendChild(element);
      walk(child, element);
    });
  };
  walk(source.body, output);
  return output.innerHTML;
}

function textLengthOf(html: string) {
  if (typeof document === "undefined") return 0;
  const element = document.createElement("div");
  element.innerHTML = html;
  return (element.textContent ?? "").replace(/\s+/g, " ").trim().length;
}

/** Text length of description HTML (what the 10-character minimum counts). */
export function descriptionTextLength(html: string) {
  return textLengthOf(html);
}

function ToolButton({ label, onClick, children, active = false, disabled = false }: { label: string; onClick: () => void; children: ReactNode; active?: boolean; disabled?: boolean }) {
  return <button
    type="button"
    className={`rich-editor-button${active ? " is-active" : ""}`}
    aria-label={label}
    aria-pressed={active}
    title={label}
    disabled={disabled}
    // Keep the caret/selection in the editor while clicking the toolbar.
    onMouseDown={(event) => event.preventDefault()}
    onClick={onClick}
  >{children}</button>;
}

type Props = {
  name: string;
  label: string;
  initialHtml?: string;
  required?: boolean;
  maxTextLength?: number;
  error?: string;
  disabled?: boolean;
  hint?: string;
  onChange?: () => void;
  className?: string;
};

export function RichTextEditor({ name, label, initialHtml = "", required = false, maxTextLength = 10000, error, disabled = false, hint, onChange, className = "field-grid-full" }: Props) {
  const { t } = useI18n();
  const id = useId();
  const editor = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  const [initialContent] = useState(() => looksLikeHtml(initialHtml) ? initialHtml : plainTextToHtml(initialHtml));
  const [html, setHtml] = useState(initialContent);
  const [textLength, setTextLength] = useState(0);
  const [active, setActive] = useState<Record<string, boolean>>({});
  const [inTable, setInTable] = useState(false);
  const [tableRows, setTableRows] = useState(3);
  const [tableColumns, setTableColumns] = useState(3);
  const [tableOpen, setTableOpen] = useState(false);

  const sync = useCallback(() => {
    const element = editor.current;
    if (!element) return;
    const next = element.innerHTML === "<br>" ? "" : element.innerHTML;
    setHtml(next);
    setTextLength(textLengthOf(next));
    onChangeRef.current?.();
  }, []);

  useEffect(() => {
    const element = editor.current;
    if (!element) return;
    element.innerHTML = initialContent;
    setTextLength(textLengthOf(initialContent));
  }, [initialContent]);

  const refreshState = useCallback(() => {
    const element = editor.current;
    const selection = typeof window === "undefined" ? null : window.getSelection();
    const anchor = selection?.anchorNode ?? null;
    if (!element || !anchor || !element.contains(anchor)) return;
    const query = (command: string) => { try { return document.queryCommandState(command); } catch { return false; } };
    let block = "";
    try { block = String(document.queryCommandValue("formatBlock")).toLowerCase().replace(/[<>]/g, ""); } catch { block = ""; }
    setActive({
      bold: query("bold"), italic: query("italic"), underline: query("underline"),
      ul: query("insertUnorderedList"), ol: query("insertOrderedList"),
      left: query("justifyLeft"), center: query("justifyCenter"), right: query("justifyRight"), justify: query("justifyFull"),
      h2: block === "h2", h3: block === "h3", p: block === "p"
    });
    const node = anchor.nodeType === Node.ELEMENT_NODE ? anchor as Element : anchor.parentElement;
    setInTable(Boolean(node?.closest("td, th")));
  }, []);

  useEffect(() => {
    document.addEventListener("selectionchange", refreshState);
    return () => document.removeEventListener("selectionchange", refreshState);
  }, [refreshState]);

  function run(command: string, value?: string) {
    const element = editor.current;
    if (!element || disabled) return;
    element.focus();
    try { document.execCommand("styleWithCSS", false, "false"); } catch { /* not supported */ }
    document.execCommand(command, false, value);
    sync();
    refreshState();
  }

  function insertHtml(markup: string) {
    const element = editor.current;
    if (!element) return;
    element.focus();
    const template = document.createElement("template");
    template.innerHTML = markup;
    const hasBlocks = Array.from(template.content.childNodes).some((node) => node instanceof HTMLElement && BLOCK_ELEMENTS.has(node.tagName));
    if (!hasBlocks) {
      document.execCommand("insertHTML", false, markup);
      sync();
      return;
    }
    // Block content (paragraphs, lists, tables) goes between top-level blocks. execCommand("insertHTML")
    // would nest it inside the current heading or paragraph, e.g. <h2><p>…</p><table>…</table></h2>.
    const selection = window.getSelection();
    let range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (!range || !element.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(element);
      range.collapse(false);
    }
    range.deleteContents();
    let block: Node | null = range.startContainer;
    while (block && block.parentNode !== element) block = block.parentNode;
    const fragment = template.content;
    const lastInserted = fragment.lastChild;
    const isEmpty = (node: Node) => !(node.textContent ?? "").trim() && !(node instanceof HTMLElement && node.querySelector("table, hr"));
    if (!block || block === element) {
      range.insertNode(fragment);
    } else if (isEmpty(block)) {
      element.replaceChild(fragment, block);
    } else {
      // Split the current block at the caret: head stays, pasted blocks follow, then the tail.
      const tailRange = document.createRange();
      tailRange.setStart(range.startContainer, range.startOffset);
      tailRange.setEndAfter(block);
      const tail = tailRange.extractContents();
      const headBlock = block;
      headBlock.parentNode?.insertBefore(fragment, headBlock.nextSibling);
      if (lastInserted && Array.from(tail.childNodes).some((node) => !isEmpty(node))) lastInserted.parentNode?.insertBefore(tail, lastInserted.nextSibling);
      if (isEmpty(headBlock)) headBlock.parentNode?.removeChild(headBlock);
    }
    if (lastInserted && selection) {
      const caret = document.createRange();
      caret.selectNodeContents(lastInserted);
      caret.collapse(false);
      selection.removeAllRanges();
      selection.addRange(caret);
    }
    sync();
  }

  function insertTable() {
    const rows = Math.min(Math.max(tableRows, 1), 30);
    const columns = Math.min(Math.max(tableColumns, 1), 10);
    const header = `<thead><tr>${Array.from({ length: columns }, (_, index) => `<th>Heading ${index + 1}</th>`).join("")}</tr></thead>`;
    const body = rows > 1 ? `<tbody>${Array.from({ length: rows - 1 }, () => `<tr>${Array.from({ length: columns }, () => "<td><br></td>").join("")}</tr>`).join("")}</tbody>` : "";
    insertHtml(`<table>${header}${body}</table><p><br></p>`);
    setTableOpen(false);
  }

  function currentCell() {
    const selection = window.getSelection();
    const anchor = selection?.anchorNode ?? null;
    const node = anchor?.nodeType === Node.ELEMENT_NODE ? anchor as Element : anchor?.parentElement;
    const cell = node?.closest("td, th");
    return cell instanceof HTMLTableCellElement && editor.current?.contains(cell) ? cell : null;
  }

  function addRow() {
    const cell = currentCell();
    const row = cell?.parentElement;
    if (!(row instanceof HTMLTableRowElement)) return;
    const table = row.closest("table");
    const next = document.createElement("tr");
    for (let index = 0; index < row.cells.length; index += 1) {
      const td = document.createElement("td");
      td.appendChild(document.createElement("br"));
      next.appendChild(td);
    }
    if (row.parentElement?.tagName === "THEAD") {
      const tbody = table?.tBodies[0] ?? table?.appendChild(document.createElement("tbody"));
      tbody?.insertBefore(next, tbody.firstChild);
    } else row.after(next);
    sync();
  }

  function addColumn() {
    const cell = currentCell();
    const table = cell?.closest("table");
    if (!cell || !table) return;
    const index = cell.cellIndex;
    for (const row of Array.from(table.rows)) {
      const isHead = row.parentElement?.tagName === "THEAD";
      const added = document.createElement(isHead ? "th" : "td");
      added.appendChild(document.createElement("br"));
      const reference = row.cells[index];
      if (reference) reference.after(added);
      else row.appendChild(added);
    }
    sync();
  }

  function deleteRow() {
    const row = currentCell()?.parentElement;
    if (!(row instanceof HTMLTableRowElement)) return;
    const table = row.closest("table");
    row.remove();
    if (table && !table.rows.length) table.remove();
    sync();
  }

  function deleteColumn() {
    const cell = currentCell();
    const table = cell?.closest("table");
    if (!cell || !table) return;
    const index = cell.cellIndex;
    for (const row of Array.from(table.rows)) row.cells[index]?.remove();
    if (!Array.from(table.rows).some((row) => row.cells.length)) table.remove();
    sync();
  }

  function deleteTable() {
    currentCell()?.closest("table")?.remove();
    sync();
  }

  function onPaste(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault();
    const pastedHtml = event.clipboardData.getData("text/html");
    const pastedText = event.clipboardData.getData("text/plain");
    if (pastedHtml) insertHtml(cleanPastedHtml(pastedHtml));
    // Plain text with line breaks / tabs (e.g. from a spreadsheet) keeps its structure.
    else if (pastedText.includes("\n") || pastedText.includes("\t")) insertHtml(plainTextToHtml(pastedText));
    else insertHtml(escapeText(pastedText));
  }

  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : "", `${id}-count`].filter(Boolean).join(" ");
  const tooLong = textLength > maxTextLength;
  return <div className={`rich-editor ${className}`}>
    <span className="rich-editor-label" id={`${id}-label`}>{t(label)}{required ? " *" : ""}</span>
    {hint && <small id={`${id}-hint`} className="rich-editor-hint">{hint}</small>}
    <div className="rich-editor-frame" aria-disabled={disabled}>
      <div className="rich-editor-toolbar" role="toolbar" aria-label={`${label} formatting`} aria-controls={`${id}-content`}>
        <div className="rich-editor-group">
          <ToolButton label={t("Paragraph")} active={active.p} onClick={() => run("formatBlock", "<p>")}><Pilcrow size={17} /></ToolButton>
          <ToolButton label={t("Heading")} active={active.h2} onClick={() => run("formatBlock", "<h2>")}><Heading2 size={17} /></ToolButton>
          <ToolButton label={t("Subheading")} active={active.h3} onClick={() => run("formatBlock", "<h3>")}><Heading3 size={17} /></ToolButton>
        </div>
        <div className="rich-editor-group">
          <ToolButton label={t("Bold")} active={active.bold} onClick={() => run("bold")}><Bold size={17} /></ToolButton>
          <ToolButton label={t("Italic")} active={active.italic} onClick={() => run("italic")}><Italic size={17} /></ToolButton>
          <ToolButton label={t("Underline")} active={active.underline} onClick={() => run("underline")}><Underline size={17} /></ToolButton>
        </div>
        <div className="rich-editor-group">
          <ToolButton label={t("Bulleted list")} active={active.ul} onClick={() => run("insertUnorderedList")}><List size={17} /></ToolButton>
          <ToolButton label={t("Numbered list")} active={active.ol} onClick={() => run("insertOrderedList")}><ListOrdered size={17} /></ToolButton>
        </div>
        <div className="rich-editor-group">
          <ToolButton label={t("Align left")} active={active.left} onClick={() => run("justifyLeft")}><AlignLeft size={17} /></ToolButton>
          <ToolButton label={t("Align center")} active={active.center} onClick={() => run("justifyCenter")}><AlignCenter size={17} /></ToolButton>
          <ToolButton label={t("Align right")} active={active.right} onClick={() => run("justifyRight")}><AlignRight size={17} /></ToolButton>
          <ToolButton label={t("Justify")} active={active.justify} onClick={() => run("justifyFull")}><AlignJustify size={17} /></ToolButton>
        </div>
        <div className="rich-editor-group">
          <ToolButton label={t("Insert table")} active={tableOpen} onClick={() => setTableOpen((open) => !open)}><Table size={17} /></ToolButton>
          {inTable && <>
            <ToolButton label={t("Add row below")} onClick={addRow}><Rows3 size={17} /></ToolButton>
            <ToolButton label={t("Add column right")} onClick={addColumn}><Columns3 size={17} /></ToolButton>
            <ToolButton label={t("Delete row")} onClick={deleteRow}><span className="rich-editor-text-icon">−R</span></ToolButton>
            <ToolButton label={t("Delete column")} onClick={deleteColumn}><span className="rich-editor-text-icon">−C</span></ToolButton>
            <ToolButton label={t("Delete table")} onClick={deleteTable}><Trash2 size={17} /></ToolButton>
          </>}
        </div>
        <div className="rich-editor-group">
          <ToolButton label={t("Clear formatting")} onClick={() => { run("removeFormat"); run("formatBlock", "<p>"); }}><RemoveFormatting size={17} /></ToolButton>
          <ToolButton label={t("Undo")} onClick={() => run("undo")}><Undo2 size={17} /></ToolButton>
          <ToolButton label={t("Redo")} onClick={() => run("redo")}><Redo2 size={17} /></ToolButton>
        </div>
      </div>
      {tableOpen && <div className="rich-editor-table-picker" role="group" aria-label={t("Insert table")}>
        <label>{t("Rows")}{" "}<input type="number" min={1} max={30} value={tableRows} onChange={(event) => setTableRows(Number(event.target.value) || 1)} /></label>
        <label>{t("Columns")}{" "}<input type="number" min={1} max={10} value={tableColumns} onChange={(event) => setTableColumns(Number(event.target.value) || 1)} /></label>
        <button type="button" className="button-primary" onMouseDown={(event) => event.preventDefault()} onClick={insertTable}>{t("Insert table")}</button>
        <small>{t("First row is the header. Paste from Excel, Google Sheets or Word to keep an existing table.")}</small>
      </div>}
      <div
        id={`${id}-content`}
        ref={editor}
        className="product-description rich-editor-content"
        contentEditable={!disabled}
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-labelledby={`${id}-label`}
        aria-describedby={describedBy}
        aria-invalid={Boolean(error) || tooLong}
        aria-required={required}
        onInput={sync}
        onBlur={sync}
        onKeyUp={refreshState}
        onMouseUp={refreshState}
        onFocus={() => { try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch { /* not supported */ } }}
        onPaste={onPaste}
      />
    </div>
    <input type="hidden" name={name} value={html} />
    <small id={`${id}-count`} className={`rich-editor-count${tooLong ? " is-over" : ""}`}>{t.num(textLength)} / {t.num(maxTextLength)}{" "}{t("characters")}</small>
    {error && <p id={`${id}-error`} role="alert" className="field-error-message">{t(error)}</p>}
  </div>;
}
