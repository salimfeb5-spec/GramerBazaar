import nodemailer from "nodemailer";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { formatCurrency } from "@/lib/currency";

export function isEmailDeliveryConfigured() {
  const port = Number(process.env.SMTP_PORT);
  return Boolean(
    process.env.SMTP_HOST &&
    Number.isInteger(port) &&
    port > 0 &&
    port <= 65535 &&
    process.env.SMTP_USER &&
    process.env.SMTP_PASSWORD &&
    process.env.SMTP_FROM &&
    process.env.NEXTAUTH_URL
  );
}

function getTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASSWORD;
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535 || !user || !pass) {
    throw new Error("Email delivery is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASSWORD.");
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    auth: { user, pass }
  });
}

export async function sendAccountEmail(to: string, subject: string, actionUrl: string, action: string) {
  const from = process.env.SMTP_FROM;
  if (!from) throw new Error("Email delivery is not configured. Set SMTP_FROM.");
  await getTransport().sendMail({
    from,
    to,
    subject,
    text: `${action}\n\nContinue securely: ${actionUrl}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>${action}</p><p><a href="${actionUrl}">Continue securely</a></p><p>If you did not request this, you can ignore this email.</p>`
  });
}

/** Generic email through SMTP (marketing fallback when Resend is not configured). Returns the message id. */
export async function sendSmtpEmail(input: { to: string; subject: string; html: string; text: string; headers?: Record<string, string> }) {
  const from = process.env.MARKETING_EMAIL_FROM || process.env.SMTP_FROM;
  if (!from) throw new Error("Email delivery is not configured. Set SMTP_FROM.");
  const info = await getTransport().sendMail({ from, to: input.to, subject: input.subject, html: input.html, text: input.text, headers: input.headers });
  return typeof info.messageId === "string" && info.messageId ? info.messageId : `smtp-${Date.now()}`;
}

/** 6-digit security code email (payout access / notification email confirmation). */
export async function sendSecurityCodeEmail(to: string, code: string, purpose: string, minutes: number) {
  const from = process.env.SMTP_FROM;
  if (!from) throw new Error("Email delivery is not configured. Set SMTP_FROM.");
  await getTransport().sendMail({
    from,
    to,
    subject: `${code} is your GramerBazaar security code`,
    text: `Your GramerBazaar security code is ${code}\n\nUse it to ${purpose}. It expires in ${minutes} minutes and can be used once.\n\nNever share this code. GramerBazaar staff will never ask for it. If you did not request it, change your password.`,
    html: `<p>Your GramerBazaar security code is</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>Use it to ${purpose}. It expires in ${minutes} minutes and can be used once.</p><p>Never share this code. GramerBazaar staff will never ask for it. If you did not request it, change your password.</p>`
  });
}

/** Security alert (new passkey, new trusted device, notification email change). */
export async function sendSecurityAlertEmail(to: string, subject: string, message: string) {
  const from = process.env.SMTP_FROM;
  if (!from) throw new Error("Email delivery is not configured. Set SMTP_FROM.");
  await getTransport().sendMail({
    from,
    to,
    subject,
    text: `${message}\n\nIf this was not you, change your password and remove unknown devices in Settings → Security.`,
    html: `<p>${message.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`)}</p><p>If this was not you, change your password and remove unknown devices in Settings → Security.</p>`
  });
}

export async function sendVendorOrderEmail(
  to: string,
  orderNumber: string,
  orderDate: Date,
  items: Array<{ productName: string; quantity: number }>,
  paid = false
) {
  const from = process.env.SMTP_FROM;
  const baseUrl = process.env.NEXTAUTH_URL;
  if (!from) throw new Error("Email delivery is not configured. Set SMTP_FROM.");
  if (!baseUrl) throw new Error("NEXTAUTH_URL must be configured to send order emails.");
  const lines = items.map(({ productName, quantity }) => `${productName} — Quantity: ${quantity}`);
  const totalQuantity = items.reduce((total, item) => total + item.quantity, 0);
  const dashboardUrl = new URL("/vendor/orders", baseUrl).toString();
  const date = orderDate.toLocaleString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE, dateStyle: "medium", timeStyle: "short" });
  const text = [
    paid ? "You have received a new order. Payment is confirmed." : "You have received a new order.",
    "",
    `Order Number: ${orderNumber}`,
    "",
    "Products:",
    ...lines,
    "",
    `Total Quantity: ${totalQuantity}`,
    `Order Date: ${date} UTC`,
    "",
    `Please log in to your Vendor Dashboard to manage this order: ${dashboardUrl}`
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
    subject: paid ? `New Paid Order ${orderNumber} - GramerBazaar` : "New Order Received - GramerBazaar",
    text,
    html: `<p>You have received a new order.${paid ? " Payment is confirmed." : ""}</p><p><strong>Order Number:</strong> ${escapeHtml(orderNumber)}</p><p><strong>Products:</strong></p><ul>${items.map((item) => `<li>${escapeHtml(item.productName)} — Quantity: ${item.quantity}</li>`).join("")}</ul><p><strong>Total Quantity:</strong> ${totalQuantity}<br><strong>Order Date:</strong> ${escapeHtml(date)} UTC</p><p>Please <a href="${escapeHtml(dashboardUrl)}">log in to your Vendor Dashboard</a> to manage this order.</p>`
  });
}

/** Vendor order event (paid, shipped, delivered, refund / return request). */
export async function sendVendorEventEmail(input: { to: string; subject: string; intro: string; orderNumber: string; detail?: string; actionUrl: string | null; actionLabel?: string }) {
  const from = process.env.SMTP_FROM;
  if (!from) throw new Error("Email delivery is not configured. Set SMTP_FROM.");
  const escape = (value: string) => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
  await getTransport().sendMail({
    from,
    to: input.to,
    subject: input.subject,
    text: [input.intro, ...(input.orderNumber ? ["", `Order Number: ${input.orderNumber}`] : []), ...(input.detail ? ["", input.detail] : []), ...(input.actionUrl ? ["", `${input.actionLabel ?? "Open in your Vendor Dashboard"}: ${input.actionUrl}`] : [])].join("\n"),
    html: `<p>${escape(input.intro)}</p>${input.orderNumber ? `<p><strong>Order Number:</strong> ${escape(input.orderNumber)}</p>` : ""}${input.detail ? `<p>${escape(input.detail)}</p>` : ""}${input.actionUrl ? `<p><a href="${escape(input.actionUrl)}">${escape(input.actionLabel ?? "Open in your Vendor Dashboard")}</a></p>` : ""}`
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
  const from = process.env.SMTP_FROM;
  const baseUrl = process.env.NEXTAUTH_URL;
  if (!from) throw new Error("Email delivery is not configured. Set SMTP_FROM.");
  if (!baseUrl) throw new Error("NEXTAUTH_URL must be configured to send order emails.");

  const addBusinessDays = (date: Date, count: number) => {
    const result = new Date(date);
    let remaining = 0;
    while (remaining < count) {
      result.setDate(result.getDate() + 1);
      if (result.getDay() !== 0 && result.getDay() !== 6) remaining += 1;
    }
    return result;
  };
  const dateFormatter = new Intl.DateTimeFormat(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE, month: "short", day: "numeric", year: "numeric" });
  const estimate = `${dateFormatter.format(addBusinessDays(input.orderDate, 5))} – ${dateFormatter.format(addBusinessDays(input.orderDate, 7))}`;
  const currencyFormatter = { format: (value: number) => formatCurrency(value, input.currency) };
  const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]!);
  const productLines = input.items.map((item) => `${item.productName} × ${item.quantity} — ${currencyFormatter.format(item.unitPrice * item.quantity)}`);
  const text = [
    `Hi ${input.customerName},`,
    "",
    `Thank you for your order ${input.orderNumber}.`,
    "",
    ...productLines,
    "",
    `Total: ${currencyFormatter.format(input.total)}`,
    `Shipping address: ${input.shippingAddress.join(", ")}`,
    `Estimated delivery: ${estimate}`,
    "",
    `${input.isGuest ? "View and track your order" : "View your orders"}: ${new URL(input.orderPath ?? "/orders", baseUrl).toString()}`
  ].join("\n");
  const productRows = input.items.map((item) => `
    <tr>
      <td style="padding:12px 8px;border-bottom:1px solid #e8edf1;color:#263746;font-size:14px;line-height:1.45;">${escapeHtml(item.productName)}</td>
      <td style="padding:12px 8px;border-bottom:1px solid #e8edf1;color:#536575;font-size:14px;text-align:center;white-space:nowrap;">${item.quantity}</td>
      <td style="padding:12px 8px;border-bottom:1px solid #e8edf1;color:#263746;font-size:14px;text-align:right;white-space:nowrap;">${escapeHtml(currencyFormatter.format(item.unitPrice * item.quantity))}</td>
    </tr>`).join("");
  const addressLines = input.shippingAddress.map((line) => `<div style="font-size:14px;line-height:1.6;color:#33495a;">${escapeHtml(line)}</div>`).join("");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Order confirmed</title></head>
<body style="margin:0;padding:0;background:#f3f6f8;font-family:Arial,Helvetica,sans-serif;color:#203344;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your GramerBazaar order ${escapeHtml(input.orderNumber)} is confirmed.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f8;padding:24px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#ffffff;border:1px solid #e5ebef;border-radius:14px;overflow:hidden;">
      <tr><td style="padding:26px 28px;background:#0a4266;color:#ffffff;">
        <div style="font-size:13px;font-weight:700;letter-spacing:.08em;">GRAMERBAZAAR</div>
        <h1 style="margin:12px 0 4px;font-size:25px;line-height:1.25;">Your order is confirmed</h1>
        <p style="margin:0;color:#dcecf4;font-size:14px;">Thank you, ${escapeHtml(input.customerName)}. We’re getting your order ready.</p>
      </td></tr>
      <tr><td style="padding:24px 28px;">
        <p style="margin:0 0 6px;color:#667987;font-size:12px;font-weight:700;letter-spacing:.08em;">ORDER NUMBER</p>
        <p style="margin:0 0 22px;color:#173c56;font-size:20px;font-weight:700;overflow-wrap:anywhere;">${escapeHtml(input.orderNumber)}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <thead><tr><th align="left" style="padding:8px;color:#667987;font-size:11px;letter-spacing:.06em;">PRODUCT</th><th align="center" style="padding:8px;color:#667987;font-size:11px;letter-spacing:.06em;">QTY</th><th align="right" style="padding:8px;color:#667987;font-size:11px;letter-spacing:.06em;">AMOUNT</th></tr></thead>
          <tbody>${productRows}</tbody>
        </table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="right" style="padding:18px 8px 22px;color:#203344;font-size:17px;font-weight:700;">Total&nbsp; ${escapeHtml(currencyFormatter.format(input.total))}</td></tr></table>
        <div style="margin:0 0 16px;padding:16px;border-radius:10px;background:#f0f8fb;">
          <p style="margin:0 0 7px;color:#0a4266;font-size:12px;font-weight:700;letter-spacing:.06em;">SHIPPING ADDRESS</p>
          ${addressLines}
        </div>
        <div style="margin:0 0 22px;padding:16px;border:1px solid #dcebe1;border-radius:10px;background:#f3faf5;">
          <p style="margin:0 0 5px;color:#537260;font-size:12px;font-weight:700;letter-spacing:.06em;">ESTIMATED DELIVERY</p>
          <p style="margin:0;color:#244b35;font-size:16px;font-weight:700;">${escapeHtml(estimate)}</p>
          <p style="margin:5px 0 0;color:#63786a;font-size:12px;">Estimated 5–7 business days; delivery timing may vary by seller and destination.</p>
        </div>
        <a href="${escapeHtml(new URL(input.orderPath ?? "/orders", baseUrl).toString())}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#0a4266;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;">${input.isGuest ? "View and track your order" : "View your orders"}</a>
      </td></tr>
      <tr><td style="padding:18px 28px;border-top:1px solid #e8edf1;color:#74838d;font-size:12px;line-height:1.5;">GramerBazaar · Bangladesh's online village marketplace.</td></tr>
    </table>
  </td></tr></table>
</body></html>`;

  await getTransport().sendMail({
    from,
    to: input.to,
    subject: `Order confirmed - ${input.orderNumber} - GramerBazaar`,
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
  const from = process.env.SMTP_FROM;
  if (!from) throw new Error("Email delivery is not configured. Set SMTP_FROM.");
  const rows = input.rows.map(([label, value]) => `
    <tr>
      <td style="padding:9px 8px;border-bottom:1px solid #e8edf1;color:#667987;font-size:12px;font-weight:700;letter-spacing:.04em;vertical-align:top;width:38%;">${escapeHtmlText(label.toUpperCase())}</td>
      <td style="padding:9px 8px;border-bottom:1px solid #e8edf1;color:#203344;font-size:14px;overflow-wrap:anywhere;">${escapeHtmlText(value)}</td>
    </tr>`).join("");
  const text = [input.heading, "", input.intro, "", ...input.rows.map(([label, value]) => `${label}: ${value}`), ...(input.body ? ["", input.body] : []), ...(input.button ? ["", `${input.button.label}: ${input.button.href}`] : [])].join("\n");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtmlText(input.heading)}</title></head>
<body style="margin:0;padding:0;background:#f3f6f8;font-family:Arial,Helvetica,sans-serif;color:#203344;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f8;padding:24px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#ffffff;border:1px solid #e5ebef;border-radius:14px;overflow:hidden;">
      <tr><td style="padding:26px 28px;background:#0a4266;color:#ffffff;">
        <div style="font-size:13px;font-weight:700;letter-spacing:.08em;">GRAMERBAZAAR</div>
        <h1 style="margin:12px 0 4px;font-size:24px;line-height:1.25;">${escapeHtmlText(input.heading)}</h1>
        <p style="margin:0;color:#dcecf4;font-size:14px;">${escapeHtmlText(input.intro)}</p>
      </td></tr>
      <tr><td style="padding:24px 28px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
        ${input.body ? `<div style="margin:18px 0;padding:16px;border-radius:10px;background:#f0f8fb;font-size:14px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;">${escapeHtmlText(input.body)}</div>` : ""}
        ${input.button ? `<p style="margin:22px 0 0;"><a href="${escapeHtmlText(input.button.href)}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#0a4266;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;">${escapeHtmlText(input.button.label)}</a></p>` : ""}
      </td></tr>
      <tr><td style="padding:18px 28px;border-top:1px solid #e8edf1;color:#74838d;font-size:12px;">GramerBazaar · Bangladesh's online village marketplace.</td></tr>
    </table>
  </td></tr></table>
</body></html>`;
  await getTransport().sendMail({ from, to: input.to, subject: input.subject, text, html, replyTo: input.replyTo });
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
  await sendBrandedEmail({
    to: input.to,
    subject: `${input.headline} - ${input.orderNumber} - GramerBazaar`,
    heading: input.headline,
    intro: `There is a shipment update for order ${input.orderNumber}.`,
    rows: [
      ["Order Number", input.orderNumber],
      ["Vendor", input.vendorName],
      ["Carrier", input.carrier],
      ["Tracking Number", input.trackingNumber],
      ["Tracking Link", input.trackingUrl ?? "Not available"],
      ["Shipment Status", input.status]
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
  await sendBrandedEmail({
    to: input.to,
    subject: `New support ticket ${input.ticketNumber}: ${input.subject}`,
    heading: "New support ticket",
    intro: `${input.name} submitted a support request.`,
    rows: [
      ["Ticket Number", input.ticketNumber],
      ["Customer Name", input.name],
      ["Email", input.email],
      ["Category", input.category],
      ["Subject", input.subject],
      ["Created", input.createdAt.toUTCString()]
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
  await sendBrandedEmail({
    to: input.to,
    subject: `Re: ${input.subject} [${input.ticketNumber}]`,
    heading: "Support replied to your ticket",
    intro: `Ticket ${input.ticketNumber} has a new response.`,
    rows: [["Ticket Number", input.ticketNumber], ["Subject", input.subject], ["Status", input.status]],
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
