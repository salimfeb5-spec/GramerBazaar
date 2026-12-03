import { test } from "node:test";
import assert from "node:assert/strict";
import { plainTextToHtml, productDescriptionHtml, productDescriptionSummary, productDescriptionText, repairBlockNesting, sanitizeProductDescription } from "@/lib/rich-text";

test("keeps safe formatting: headings, bold, lists, alignment, justify", () => {
  const html = sanitizeProductDescription('<h2 style="text-align:center">Hand woven</h2><p style="text-align:justify">Long <strong>bold</strong> <em>soft</em> <u>u</u></p><ul><li>One</li></ul><ol><li>First</li></ol>');
  assert.equal(html, '<h2 style="text-align:center">Hand woven</h2><p style="text-align:justify">Long <strong>bold</strong> <em>soft</em> <u>u</u></p><ul><li>One</li></ul><ol><li>First</li></ol>');
});

test("keeps tables with header cells and valid spans", () => {
  const html = sanitizeProductDescription('<table><thead><tr><th colspan="2" style="text-align:left">Size chart</th></tr></thead><tbody><tr><td rowspan="999">S</td><td colspan="3">12 in</td></tr></tbody></table>');
  assert.equal(html, '<table><thead><tr><th colspan="2" style="text-align:left">Size chart</th></tr></thead><tbody><tr><td>S</td><td colspan="3">12 in</td></tr></tbody></table>');
  assert.match(productDescriptionHtml(html), /^<div class="rich-table"><table>/);
});

test("removes scripts, handlers, links, images, colors and classes", () => {
  const html = sanitizeProductDescription('<p class="x" onclick="alert(1)" style="color:red;text-align:right;position:fixed">Hi<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">link</a></p><iframe src="https://evil"></iframe><style>p{}</style>');
  assert.equal(html, '<p style="text-align:right">Hilink</p>');
});

test("maps pasted Word/Docs markup onto safe tags", () => {
  assert.equal(sanitizeProductDescription('<h1>Title</h1><b>B</b><i>I</i><p align="center">C</p><font face="x">F</font>'), '<h2>Title</h2><strong>B</strong><em>I</em><p style="text-align:center">C</p><span>F</span>');
});

test("legacy plain text keeps paragraphs, line breaks, lists and tab tables", () => {
  const html = plainTextToHtml("Line one\nline two\n\nCare:\n• Spot clean\n• Dry flat\n\n1. Open\n2. Use\n\nSize\tWidth\tHeight\nSmall\t12 in\t10 in\n\nMaterial\tJute\nWeight\t0.9 lb");
  assert.equal(html, "<p>Line one<br>line two</p><p>Care:</p><ul><li>Spot clean</li><li>Dry flat</li></ul><ol><li>Open</li><li>Use</li></ol><table><thead><tr><th>Size</th><th>Width</th><th>Height</th></tr></thead><tbody><tr><td>Small</td><td>12 in</td><td>10 in</td></tr></tbody></table><table><tbody><tr><td>Material</td><td>Jute</td></tr><tr><td>Weight</td><td>0.9 lb</td></tr></tbody></table>");
  assert.match(sanitizeProductDescription("A < B & C\n\nNext"), /^<p>A &lt; B &amp; C<\/p><p>Next<\/p>$/);
});

test("plain text extraction for search, meta and moderation", () => {
  const text = productDescriptionText('<h2>Specs</h2><p>Soft &amp; strong</p><ul><li>One</li><li>Two</li></ul><table><tr><th>Size</th><th>Width</th></tr><tr><td>S</td><td>12 in</td></tr></table>');
  assert.equal(text, "Specs\nSoft & strong\n• One\n• Two\n\nSize | Width\nS | 12 in");
  assert.equal(productDescriptionText("Plain old text"), "Plain old text");
});

test("blocks pasted inside a heading are moved out of it (contentEditable nesting)", () => {
  const html = sanitizeProductDescription("<h2>Title</h2><h2>\n<p style=\"text-align: justify\">Body <strong>bold</strong></p>\n<ul><li>One</li></ul>\n</h2><h3>Specs</h3><h2><table><tbody><tr><td>A</td><td>B</td></tr></tbody></table></h2>");
  assert.equal(html, "<h2>Title</h2><p style=\"text-align:justify\">Body <strong>bold</strong></p>\n<ul><li>One</li></ul>\n<h3>Specs</h3><table><tbody><tr><td>A</td><td>B</td></tr></tbody></table>");
  assert.equal(repairBlockNesting("<p>Intro<br />more</p><h3>Ok</h3>"), "<p>Intro<br />more</p><h3>Ok</h3>");
  assert.equal(repairBlockNesting("<ul><li><p>Item</p><ul><li>Nested</li></ul></li></ul>"), "<ul><li><p>Item</p><ul><li>Nested</li></ul></li></ul>");
});

test("summary uses paragraph text only", () => {
  assert.equal(productDescriptionSummary("<h2>Handwoven in Dhaka</h2><p>Each tote is woven by hand.</p><table><tr><td>A</td></tr></table><p>Lined with <strong>cotton</strong>.</p>"), "Each tote is woven by hand. Lined with cotton.");
  assert.equal(productDescriptionSummary("<ul><li>One</li></ul>"), "• One");
  assert.equal(productDescriptionSummary("Plain\ntext"), "Plain text");
});
