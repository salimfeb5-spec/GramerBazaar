import nodemailer from "nodemailer";
import { EMAIL_LOGO_URL } from "@/lib/email-layout";
import { emailFont, emailLang, emailTranslator } from "@/lib/i18n/email";

/**
 * Email delivery for account, order and staff email. Two transports, chosen by environment variables:
 *   1. Resend (preferred): RESEND_API_KEY + a sender (SMTP_FROM, else MARKETING_EMAIL_FROM).
 *   2. SMTP fallback: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM.
 * Marketing email (reminders) uses Resend through marketing-resend.ts with the same two variables.
 */
function smtpConfigured() {
  const port = Number(process.env.SMTP_PORT);
  return Boolean(process.env.SMTP_HOST && Number.isInteger(port) && port > 0 && port <= 65535 && process.env.SMTP_USER && process.env.SMTP_PASSWORD && process.env.SMTP_FROM);
}

/** Sender for account/order/staff email: SMTP_FROM if set, otherwise the verified Resend sender (MARKETING_EMAIL_FROM). */
export function transactionalFrom() {
  return process.env.SMTP_FROM?.trim() || (process.env.RESEND_API_KEY ? process.env.MARKETING_EMAIL_FROM?.trim() : "") || "";
}

/** Which transport account email uses right now ("none" = not configured). */
export function emailTransport(): "resend" | "smtp" | "none" {
  if (process.env.RESEND_API_KEY && transactionalFrom()) return "resend";
  if (smtpConfigured()) return "smtp";
  return "none";
}

export function isEmailDeliveryConfigured() {
  return emailTransport() !== "none" && Boolean(process.env.NEXTAUTH_URL);
}

type MailOptions = { from: string; to: string | string[]; subject: string; text: string; html: string; replyTo?: string; headers?: Record<string, string>; idempotencyKey?: string };

const RESEND_ENDPOINT = "https://api.resend.com/emails";

/** Sends one email through Resend's HTTP API. Never logs or returns the API key. */
async function sendWithResend(options: MailOptions): Promise<{ messageId: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("Email delivery is not configured. Set RESEND_API_KEY.");
  let response: Response;
  try {
    response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey.slice(0, 256) } : {}) },
      body: JSON.stringify({
        from: options.from, to: Array.isArray(options.to) ? options.to : [options.to], subject: options.subject, text: options.text, html: options.html,
        ...(options.replyTo ? { reply_to: options.replyTo } : {}),
        ...(options.headers ? { headers: options.headers } : {})
      }),
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    throw new Error("Resend could not be reached; the email will be retried.");
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => null) as { message?: string } | null;
    throw new Error(`Resend did not accept the email (HTTP ${response.status}${detail?.message ? `: ${String(detail.message).slice(0, 160)}` : ""}).`);
  }
  const body = await response.json().catch(() => null) as { id?: string } | null;
  return { messageId: body?.id ? String(body.id) : `resend-${Date.now()}` };
}

/** The transport used by every email helper in this file (same sendMail shape as nodemailer). */
function getTransport() {
  const kind = emailTransport();
  if (kind === "resend") return { sendMail: (options: MailOptions) => sendWithResend(options) };
  if (kind === "none") throw new Error("Email delivery is not configured. Set RESEND_API_KEY and MARKETING_EMAIL_FROM (or SMTP_*).");
  const port = Number(process.env.SMTP_PORT);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
  });
}

export async function sendAccountEmail(to: string, subject: string, actionUrl: string, action: string) {
  const from = transactionalFrom();
  if (!from) throw new Error("Email delivery is not configured. Set MARKETING_EMAIL_FROM (or SMTP_FROM).");
  const t = await emailTranslator(to);
  await getTransport().sendMail({
    from,
    to,
    subject: t(subject),
    text: `${t(action)}\n\n${t("Continue securely")}: ${actionUrl}\n\n${t("If you did not request this, you can ignore this email.")}`,
    html: `<div lang="${emailLang(t)}" style="font-family:${emailFont(t)}"><p>${t(action)}</p><p><a href="${actionUrl}">${t("Continue securely")}</a></p><p>${t("If you did not request this, you can ignore this email.")}</p></div>`
  });
}

/** Generic email through the configured transport (Resend or SMTP). Returns the message id. */
export async function sendSmtpEmail(input: { to: string; subject: string; html: string; text: string; headers?: Record<string, string>; transactional?: boolean; idempotencyKey?: string }) {
  // Transactional mail (staff order notifications) uses the account sender; marketing prefers the marketing sender.
  const from = input.transactional ? transactionalFrom() : process.env.MARKETING_EMAIL_FROM || process.env.SMTP_FROM;
  if (!from) throw new Error("Email delivery is not configured. Set MARKETING_EMAIL_FROM (or SMTP_FROM).");
  const info = await getTransport().sendMail({ from, to: input.to, subject: input.subject, html: input.html, text: input.text, headers: input.headers, idempotencyKey: input.idempotencyKey });
  return typeof info.messageId === "string" && info.messageId ? info.messageId : `smtp-${Date.now()}`;
}

/** 6-digit security code email (payout access / notification email confirmation). */
export async function sendSecurityCodeEmail(to: string, code: string, purpose: string, minutes: number) {
  const from = transactionalFrom();
  if (!from) throw new Error("Email delivery is not configured. Set MARKETING_EMAIL_FROM (or SMTP_FROM).");
  const t = await emailTranslator(to);
  const usage = t("Use it to {purpose}. It expires in {minutes} minutes and can be used once.", { purpose: t(purpose), minutes });
  const warning = t("Never share this code. GramerBazaar staff will never ask for it. If you did not request it, change your password.");
  await getTransport().sendMail({
    from,
    to,
    // The code itself stays in Latin digits so it can be typed into the form on any keyboard.
    subject: t("{code} is your GramerBazaar security code", { code: `${code}\u200B` }).replace("\u200B", ""),
    text: `${t("Your GramerBazaar security code is")} ${code}\n\n${usage}\n\n${warning}`,
    html: `<div lang="${emailLang(t)}" style="font-family:${emailFont(t)}"><p>${t("Your GramerBazaar security code is")}</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>${usage}</p><p>${warning}</p></div>`
  });
}

/** Security alert (new passkey, new trusted device, notification email change). */
export async function sendSecurityAlertEmail(to: string, subject: string, message: string) {
  const from = transactionalFrom();
  if (!from) throw new Error("Email delivery is not configured. Set MARKETING_EMAIL_FROM (or SMTP_FROM).");
  const t = await emailTranslator(to);
  const advice = t("If this was not you, change your password and remove unknown devices in Settings → Security.");
  await getTransport().sendMail({
    from,
    to,
    subject: t(subject),
    text: `${t(message)}\n\n${advice}`,
    html: `<div lang="${emailLang(t)}" style="font-family:${emailFont(t)}"><p>${t(message).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`)}</p><p>${advice}</p></div>`
  });
}

export async function sendVendorOrderEmail(
  to: string,
  orderNumber: string,
  orderDate: Date,
  items: Array<{ productName: string; quantity: number }>,
  paid = false
) {
  const from = transactionalFrom();
  const baseUrl = process.env.NEXTAUTH_URL;
  if (!from) throw new Error("Email delivery is not configured. Set MARKETING_EMAIL_FROM (or SMTP_FROM).");
  if (!baseUrl) throw new Error("NEXTAUTH_URL must be configured to send order emails.");
  const t = await emailTranslator(to);
  const lines = items.map(({ productName, quantity }) => `${productName} — ${t("Quantity")}: ${t.num(quantity)}`);
  const totalQuantity = items.reduce((total, item) => total + item.quantity, 0);
  const dashboardUrl = new URL("/vendor/orders", baseUrl).toString();
  const date = t.date(orderDate, { dateStyle: "medium", timeStyle: "short" });
  const opening = paid ? t("You have received a new order. Payment is confirmed.") : t("You have received a new order.");
  const text = [
    opening,
    "",
    `${t("Order Number")}: ${orderNumber}`,
    "",
    `${t("Products")}:`,
    ...lines,
    "",
    `${t("Total Quantity")}: ${t.num(totalQuantity)}`,
    `${t("Order Date")}: ${date} ${t("(Bangladesh time)")}`,
    "",
    `${t("Please log in to your Vendor Dashboard to manage this order")}: ${dashboardUrl}`
  ].join("\n");
  const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]!);
  await getTransport().sendMail({
    from,
    to,
    subject: paid ? t("New Paid Order {orderNumber} - GramerBazaar", { orderNumber }) : t("New Order Received - GramerBazaar"),
    text,
    html: `<div lang="${emailLang(t)}" style="font-family:${emailFont(t)}"><p>${escapeHtml(opening)}</p><p><strong>${t("Order Number")}:</strong> ${escapeHtml(orderNumber)}</p><p><strong>${t("Products")}:</strong></p><ul>${items.map((item) => `<li>${escapeHtml(item.productName)} — ${t("Quantity")}: ${t.num(item.quantity)}</li>`).join("")}</ul><p><strong>${t("Total Quantity")}:</strong> ${t.num(totalQuantity)}<br><strong>${t("Order Date")}:</strong> ${escapeHtml(date)} ${t("(Bangladesh time)")}</p><p><a href="${escapeHtml(dashboardUrl)}">${t("Log in to your Vendor Dashboard")}</a> ${t("to manage this order.")}</p></div>`
  });
}

/** Vendor order event (paid, shipped, delivered, refund / return request). */
export async function sendVendorEventEmail(input: { to: string; subject: string; intro: string; orderNumber: string; detail?: string; actionUrl: string | null; actionLabel?: string }) {
  const from = transactionalFrom();
  if (!from) throw new Error("Email delivery is not configured. Set MARKETING_EMAIL_FROM (or SMTP_FROM).");
  const t = await emailTranslator(input.to);
  const escape = (value: string) => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
  const intro = t(input.intro);
  const detail = input.detail ? t(input.detail) : "";
  const actionLabel = t(input.actionLabel ?? "Open in your Vendor Dashboard");
  await getTransport().sendMail({
    from,
    to: input.to,
    subject: t(input.subject),
    text: [intro, ...(input.orderNumber ? ["", `${t("Order Number")}: ${input.orderNumber}`] : []), ...(detail ? ["", detail] : []), ...(input.actionUrl ? ["", `${actionLabel}: ${input.actionUrl}`] : [])].join("\n"),
    html: `<div lang="${emailLang(t)}" style="font-family:${emailFont(t)}"><p>${escape(intro)}</p>${input.orderNumber ? `<p><strong>${t("Order Number")}:</strong> ${escape(input.orderNumber)}</p>` : ""}${detail ? `<p>${escape(detail)}</p>` : ""}${input.actionUrl ? `<p><a href="${escape(input.actionUrl)}">${escape(actionLabel)}</a></p>` : ""}</div>`
  });
}

export async function sendCustomerOrderConfirmationEmail(input: {
  to: string;
  customerName: string;
  orderNumber: string;
  orderDate: Date;
  items: Array<{ productName: string; quantity: number; unitPrice: number }>;
  total: number;
  currency: string;
  shippingAddress: string[];
  /** Link to the order (guests: the signed guest order page). Default: /orders. */
  orderPath?: string;
  isGuest?: boolean;
}) {
  const from = transactionalFrom();
  const baseUrl = process.env.NEXTAUTH_URL;
  if (!from) throw new Error("Email delivery is not configured. Set MARKETING_EMAIL_FROM (or SMTP_FROM).");
  if (!baseUrl) throw new Error("NEXTAUTH_URL must be configured to send order emails.");
  const t = await emailTranslator(input.to);

  // Bangladesh working week: Friday is the weekly holiday.
  const addBusinessDays = (date: Date, count: number) => {
    const result = new Date(date);
    let remaining = 0;
    while (remaining < count) {
      result.setDate(result.getDate() + 1);
      if (result.getDay() !== 5) remaining += 1;
    }
    return result;
  };
  const dateOptions: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };
  const estimate = `${t.date(addBusinessDays(input.orderDate, 5), dateOptions)} – ${t.date(addBusinessDays(input.orderDate, 7), dateOptions)}`;
  const money = (value: number) => t.money(value, input.currency);
  const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]!);
  const viewLabel = input.isGuest ? t("View and track your order") : t("View your orders");
  const orderUrl = new URL(input.orderPath ?? "/orders", baseUrl).toString();
  const font = emailFont(t);
  const productLines = input.items.map((item) => `${item.productName} × ${t.num(item.quantity)} — ${money(item.unitPrice * item.quantity)}`);
  const text = [
    t("Hi {name},", { name: input.customerName }),
    "",
    t("Thank you for your order {orderNumber}.", { orderNumber: input.orderNumber }),
    "",
    ...productLines,
    "",
    `${t("Total")}: ${money(input.total)}`,
    `${t("Shipping address")}: ${input.shippingAddress.join(", ")}`,
    `${t("Estimated delivery")}: ${estimate}`,
    "",
    `${viewLabel}: ${orderUrl}`
  ].join("\n");
  const productRows = input.items.map((item) => `
    <tr>
      <td style="padding:12px 8px;border-bottom:1px solid #e8edf1;color:#263746;font-size:14px;line-height:1.45;">${escapeHtml(item.productName)}</td>
      <td style="padding:12px 8px;border-bottom:1px solid #e8edf1;color:#536575;font-size:14px;text-align:center;white-space:nowrap;">${t.num(item.quantity)}</td>
      <td style="padding:12px 8px;border-bottom:1px solid #e8edf1;color:#263746;font-size:14px;text-align:right;white-space:nowrap;">${escapeHtml(money(item.unitPrice * item.quantity))}</td>
    </tr>`).join("");
  const addressLines = input.shippingAddress.map((line) => `<div style="font-size:14px;line-height:1.6;color:#33495a;">${escapeHtml(line)}</div>`).join("");
  const html = `<!doctype html>
<html lang="${emailLang(t)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${t("Order confirmed")}</title></head>
<body style="margin:0;padding:0;background:#f3f6f8;font-family:${font};color:#203344;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(t("Your GramerBazaar order {orderNumber} is confirmed.", { orderNumber: input.orderNumber }))}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f8;padding:24px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#ffffff;border:1px solid #e5ebef;border-radius:14px;overflow:hidden;">
<tr><td align="center" style="padding:18px 28px 10px;background:#ffffff;"><img src="${EMAIL_LOGO_URL}" width="200" alt="GramerBazaar" style="display:block;border:0;width:200px;max-width:100%;height:auto;"></td></tr>
      <tr><td style="padding:22px 28px;background:#006a4e;color:#ffffff;">
        <h1 style="margin:12px 0 4px;font-size:25px;line-height:1.25;">${t("Your order is confirmed")}</h1>
        <p style="margin:0;color:#e3f4ec;font-size:14px;">${escapeHtml(t("Thank you, {name}. We’re getting your order ready.", { name: input.customerName }))}</p>
      </td></tr>
      <tr><td style="padding:24px 28px;">
        <p style="margin:0 0 6px;color:#667987;font-size:12px;font-weight:700;letter-spacing:.08em;">${t("ORDER NUMBER")}</p>
        <p style="margin:0 0 22px;color:#173c56;font-size:20px;font-weight:700;overflow-wrap:anywhere;">${escapeHtml(input.orderNumber)}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <thead><tr><th align="left" style="padding:8px;color:#667987;font-size:11px;letter-spacing:.06em;">${t("PRODUCT")}</th><th align="center" style="padding:8px;color:#667987;font-size:11px;letter-spacing:.06em;">${t("QTY")}</th><th align="right" style="padding:8px;color:#667987;font-size:11px;letter-spacing:.06em;">${t("AMOUNT")}</th></tr></thead>
          <tbody>${productRows}</tbody>
        </table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="right" style="padding:18px 8px 22px;color:#203344;font-size:17px;font-weight:700;">${t("Total")}&nbsp; ${escapeHtml(money(input.total))}</td></tr></table>
        <div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#f0f8fb;">
          <p style="margin:0 0 7px;color:#0a4266;font-size:12px;font-weight:700;letter-spacing:.06em;">${t("SHIPPING ADDRESS")}</p>
          ${addressLines}
        </div>
        <div style="margin:0 0 22px;padding:16px;border:1px solid #dcebe1;border-radius:10px;background:#f3faf5;">
          <p style="margin:0 0 5px;color:#537260;font-size:12px;font-weight:700;letter-spacing:.06em;">${t("ESTIMATED DELIVERY")}</p>
          <p style="margin:0;color:#244b35;font-size:16px;font-weight:700;">${escapeHtml(estimate)}</p>
          <p style="margin:5px 0 0;color:#63786a;font-size:12px;">${t("Estimated 5–7 working days; delivery timing may vary by seller and destination.")}</p>
        </div>
        <a href="${escapeHtml(orderUrl)}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#006a4e;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;">${viewLabel}</a>
      </td></tr>
      <tr><td style="padding:18px 28px;border-top:1px solid #e8edf1;color:#74838d;font-size:12px;line-height:1.5;">${t("GramerBazaar · Bangladesh's online village marketplace.")}</td></tr>
    </table>
  </td></tr></table>
</body></html>`;

  await getTransport().sendMail({
    from,
    to: input.to,
    subject: t("Order confirmed - {orderNumber} - GramerBazaar", { orderNumber: input.orderNumber }),
    text,
    html
  });
}

const escapeHtmlText = (value: string) => value.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "\"": "&quot;",
  "'": "&#39;"
})[character]!);

/** Branded email in the recipient's language. Labels and fixed text are English keys translated here. */
async function sendBrandedEmail(input: {
  to: string | string[];
  subject: string;
  heading: string;
  intro: string;
  rows: Array<[string, string]>;
  body?: string;
  button?: { label: string; href: string };
  replyTo?: string;
}) {
  const from = transactionalFrom();
  if (!from) throw new Error("Email delivery is not configured. Set MARKETING_EMAIL_FROM (or SMTP_FROM).");
  const t = await emailTranslator(input.to);
  const heading = t(input.heading);
  const intro = t(input.intro);
  const subject = t(input.subject);
  const translatedRows = input.rows.map(([label, value]) => [t(label), value] as const);
  const rows = translatedRows.map(([label, value]) => `
    <tr>
      <td style="padding:9px 8px;border-bottom:1px solid #e8edf1;color:#667987;font-size:12px;font-weight:700;letter-spacing:.04em;vertical-align:top;width:38%;">${escapeHtmlText(t.locale === "bn" ? label : label.toUpperCase())}</td>
      <td style="padding:9px 8px;border-bottom:1px solid #e8edf1;color:#203344;font-size:14px;overflow-wrap:anywhere;">${escapeHtmlText(value)}</td>
    </tr>`).join("");
  const buttonLabel = input.button ? t(input.button.label) : "";
  const text = [heading, "", intro, "", ...translatedRows.map(([label, value]) => `${label}: ${value}`), ...(input.body ? ["", input.body] : []), ...(input.button ? ["", `${buttonLabel}: ${input.button.href}`] : [])].join("\n");
  const html = `<!doctype html>
<html lang="${emailLang(t)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtmlText(heading)}</title></head>
<body style="margin:0;padding:0;background:#f3f6f8;font-family:${emailFont(t)};color:#203344;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f8;padding:24px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#ffffff;border:1px solid #e5ebef;border-radius:14px;overflow:hidden;">
<tr><td align="center" style="padding:18px 28px 10px;background:#ffffff;"><img src="${EMAIL_LOGO_URL}" width="200" alt="GramerBazaar" style="display:block;border:0;width:200px;max-width:100%;height:auto;"></td></tr>
      <tr><td style="padding:22px 28px;background:#006a4e;color:#ffffff;">
        <h1 style="margin:12px 0 4px;font-size:24px;line-height:1.25;">${escapeHtmlText(heading)}</h1>
        <p style="margin:0;color:#e3f4ec;font-size:14px;">${escapeHtmlText(intro)}</p>
      </td></tr>
      <tr><td style="padding:24px 28px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
        ${input.body ? `<div style="margin:18px 0;padding:16px;border-radius:10px;background:#f0f8fb;font-size:14px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;">${escapeHtmlText(input.body)}</div>` : ""}
        ${input.button ? `<p style="margin:22px 0 0;"><a href="${escapeHtmlText(input.button.href)}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#006a4e;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;">${escapeHtmlText(buttonLabel)}</a></p>` : ""}
      </td></tr>
      <tr><td style="padding:18px 28px;border-top:1px solid #e8edf1;color:#74838d;font-size:12px;">${t("GramerBazaar · Bangladesh's online village marketplace.")}</td></tr>
    </table>
  </td></tr></table>
</body></html>`;
  await getTransport().sendMail({ from, to: input.to, subject, text, html, replyTo: input.replyTo });
}

function appUrl(path: string) {
  const baseUrl = process.env.NEXTAUTH_URL;
  if (!baseUrl) throw new Error("NEXTAUTH_URL must be configured to send emails.");
  return new URL(path, baseUrl).toString();
}

export async function sendShipmentUpdateEmail(input: {
  to: string;
  orderId: string;
  orderNumber: string;
  vendorName: string;
  carrier: string;
  trackingNumber: string;
  trackingUrl: string | null;
  status: string;
  headline: string;
  /** Guests: the signed guest order page. Default: /orders/<id>. */
  orderPath?: string;
}) {
  const t = await emailTranslator(input.to);
  await sendBrandedEmail({
    to: input.to,
    subject: `${t(input.headline)} - ${input.orderNumber} - GramerBazaar`,
    heading: input.headline,
    intro: t("There is a shipment update for order {orderNumber}.", { orderNumber: input.orderNumber }),
    rows: [
      ["Order Number", input.orderNumber],
      ["Vendor", input.vendorName],
      ["Carrier", t(input.carrier)],
      ["Tracking Number", input.trackingNumber],
      ["Tracking Link", input.trackingUrl ?? t("Not available")],
      ["Shipment Status", t(input.status)]
    ],
    button: { label: "View Order", href: appUrl(input.orderPath ?? `/orders/${input.orderId}`) }
  });
}

export async function sendSupportTicketAdminEmail(input: {
  to: string[];
  ticketId: string;
  ticketNumber: string;
  name: string;
  email: string;
  category: string;
  subject: string;
  message: string;
  createdAt: Date;
}) {
  const t = await emailTranslator(input.to);
  await sendBrandedEmail({
    to: input.to,
    subject: t("New support ticket {ticketNumber}: {subject}", { ticketNumber: input.ticketNumber, subject: input.subject }),
    heading: "New support ticket",
    intro: t("{name} submitted a support request.", { name: input.name }),
    rows: [
      ["Ticket Number", input.ticketNumber],
      ["Customer Name", input.name],
      ["Email", input.email],
      ["Category", t.status(input.category, t(input.category))],
      ["Subject", input.subject],
      ["Created", t.date(input.createdAt, { dateStyle: "medium", timeStyle: "short" })]
    ],
    body: input.message,
    button: { label: "Open in Support Center", href: appUrl(`/admin/support/${input.ticketId}`) },
    replyTo: input.email
  });
}

export async function sendSupportReplyEmail(input: {
  to: string;
  ticketId: string;
  ticketNumber: string;
  subject: string;
  status: string;
  message: string;
}) {
  const t = await emailTranslator(input.to);
  await sendBrandedEmail({
    to: input.to,
    subject: `Re: ${input.subject} [${input.ticketNumber}]`,
    heading: "Support replied to your ticket",
    intro: t("Ticket {ticketNumber} has a new response.", { ticketNumber: input.ticketNumber }),
    rows: [["Ticket Number", input.ticketNumber], ["Subject", input.subject], ["Status", t.status(input.status, t(input.status))]],
    body: input.message,
    button: { label: "View Ticket", href: appUrl(`/support/${input.ticketId}`) }
  });
}

export function accountActionUrl(path: string, token: string, params: Record<string, string> = {}) {
  const baseUrl = process.env.NEXTAUTH_URL;
  if (!baseUrl) throw new Error("NEXTAUTH_URL must be configured to send account emails.");
  const url = new URL(path, baseUrl);
  url.searchParams.set("token", token);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}
