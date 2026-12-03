import { z } from "zod";
import { isEmailDeliveryConfigured, sendSmtpEmail } from "@/lib/account-email";

type MarketingMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  marketingEmailId: string;
  /** One-click unsubscribe URL (List-Unsubscribe header). */
  unsubscribeUrl?: string;
};

export function isMarketingEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.MARKETING_EMAIL_FROM) || isEmailDeliveryConfigured();
}

/**
 * Marketing email: Resend when RESEND_API_KEY + MARKETING_EMAIL_FROM are set, otherwise the site's
 * SMTP server, so cart reminders and campaigns work at launch without a Resend account.
 */
export async function sendMarketingEmail(message: MarketingMessage): Promise<string> {
  if (process.env.RESEND_API_KEY && process.env.MARKETING_EMAIL_FROM) return sendMarketingEmailWithResend(message);
  if (!isEmailDeliveryConfigured()) throw new MarketingDeliveryError("Marketing email is not configured (set SMTP_* or RESEND_API_KEY).", "rejected");
  try {
    return await sendSmtpEmail({
      to: message.to, subject: message.subject, html: message.html, text: message.text,
      headers: message.unsubscribeUrl ? { "List-Unsubscribe": `<${message.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : undefined
    });
  } catch {
    throw new MarketingDeliveryError("SMTP did not accept the marketing email; delivery outcome is unknown.", "unknown");
  }
}

export class MarketingDeliveryError extends Error {
  constructor(message: string, readonly outcome: "rejected" | "unknown", readonly status?: number) {
    super(message);
    this.name = "MarketingDeliveryError";
  }
}

const responseSchema = z.object({ id: z.string().min(1) });

export async function sendMarketingEmailWithResend(message: MarketingMessage): Promise<string> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MARKETING_EMAIL_FROM;
  if (!apiKey || !from) throw new MarketingDeliveryError("Marketing email is not configured.", "rejected");
  if (!message.idempotencyKey || message.idempotencyKey.length > 256) {
    throw new MarketingDeliveryError("A valid marketing email idempotency key is required.", "rejected");
  }
  if (!/^[a-zA-Z0-9_-]{1,256}$/.test(message.marketingEmailId)) {
    throw new MarketingDeliveryError("A valid marketing email ID is required.", "rejected");
  }

  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": message.idempotencyKey
      },
      body: JSON.stringify({
        from, to: [message.to], subject: message.subject, html: message.html, text: message.text,
        tags: [{ name: "marketing_email_id", value: message.marketingEmailId }],
        ...(message.unsubscribeUrl ? { headers: { "List-Unsubscribe": `<${message.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {})
      }),
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    throw new MarketingDeliveryError("Resend request failed; delivery outcome is unknown.", "unknown");
  }

  if (!response.ok) {
    const outcome = response.status >= 500 || response.status === 408 || response.status === 409 ? "unknown" : "rejected";
    throw new MarketingDeliveryError("Resend did not accept the marketing email.", outcome, response.status);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new MarketingDeliveryError("Resend returned an invalid response; delivery outcome is unknown.", "unknown");
  }
  const parsed = responseSchema.safeParse(body);
  if (!parsed.success) throw new MarketingDeliveryError("Resend response is missing an email ID; delivery outcome is unknown.", "unknown");
  return parsed.data.id;
}
