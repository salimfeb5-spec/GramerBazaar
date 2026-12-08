import { createHmac, timingSafeEqual } from "node:crypto";
import { getAuthSecret } from "@/lib/auth-secret";

/** Shared HTML for marketing-style emails (vendor engagement, review requests). Inline styles only. */

/** Absolute URL of the GramerBazaar logo for emails (email clients need a public https URL). */
export const EMAIL_LOGO_URL = "https://gramerbazaar.com/assets/logo/gramerbazaar-logo-email-v2.png";

export const escapeEmailHtml = (value: string) => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

export function emailButton(href: string, label: string) {
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:22px 0"><tr><td style="border-radius:8px;background:#006a4e"><a href="${escapeEmailHtml(href)}" style="display:inline-block;padding:13px 24px;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px">${escapeEmailHtml(label)}</a></td></tr></table>`;
}

export function emailLayout(input: { preheader: string; bodyHtml: string; footerHtml: string; pixelUrl?: string; lang?: "bn" | "en" }) {
  return `<!DOCTYPE html><html lang="${input.lang === "en" ? "en-BD" : "bn-BD"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GramerBazaar</title></head>
<body style="margin:0;padding:0;background:#f3f6f9">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeEmailHtml(input.preheader)}</span>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f6f9"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:12px;border:1px solid #dfe7ee">
<tr><td style="padding:20px 26px 6px"><img src="${EMAIL_LOGO_URL}" width="180" alt="GramerBazaar" style="display:block;border:0;width:180px;max-width:100%;height:auto"></td></tr>
<tr><td style="padding:6px 26px 24px;font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#172536">${input.bodyHtml}</td></tr>
</table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px"><tr><td style="padding:14px 26px;font-family:Arial,sans-serif;font-size:12px;line-height:1.5;color:#5b6b7a">${input.footerHtml}</td></tr></table>
</td></tr></table>${input.pixelUrl ? `<img src="${escapeEmailHtml(input.pixelUrl)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">` : ""}
</body></html>`;
}

/** Signed token for one-click email opt-outs (no account sign-in needed). */

export function emailOptOutToken(kind: "vendor-engagement" | "review-requests", id: string, secret = getAuthSecret()) {
  if (!secret) throw new Error("AUTH_SECRET is required for email opt-out links.");
  const signature = createHmac("sha256", secret).update(`email-opt-out:${kind}:${id}`).digest("base64url").slice(0, 32);
  return `${Buffer.from(id).toString("base64url")}.${signature}`;
}

export function readEmailOptOutToken(kind: "vendor-engagement" | "review-requests", token: string, secret = getAuthSecret()) {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature || !secret) return null;
  let id: string;
  try {
    id = Buffer.from(encoded, "base64url").toString("utf8");
  } catch {
    return null;
  }
  if (!id || id.length > 100) return null;
  const expected = Buffer.from(createHmac("sha256", secret).update(`email-opt-out:${kind}:${id}`).digest("base64url").slice(0, 32));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? id : null;
}
