import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { emailButton, emailLayout, emailOptOutToken, escapeEmailHtml } from "@/lib/email-layout";
import { MarketingDeliveryError, isMarketingEmailConfigured, sendMarketingEmail } from "@/lib/marketing-resend";
import { createMarketingUnsubscribeToken } from "@/lib/marketing-unsubscribe";
import { siteUrl } from "@/lib/seo";
import { formatCurrency } from "@/lib/currency";
import { createTranslator, type Translate } from "@/lib/i18n/translate";
import { emailFont, emailTranslator } from "@/lib/i18n/email";

/**
 * Email reminders every 3 days (Admin → Marketing → Email Reminders). OFF by default; only the Master Admin
 * switches them on. One email per person per 3-day cycle (unique log row), failed sends are retried within the
 * cycle, and every attempt is logged. Customers who unsubscribed from marketing and vendors who stopped seller
 * emails are skipped, as are disabled, deleted, unverified, guest and test accounts.
 * Outside Vercel production nothing is really sent (DRY_RUN) unless EMAIL_REMINDERS_ALLOW_SEND=true.
 * Runs hourly (/api/cron/email-reminders) in time-boxed batches; see runEmailReminders.
 */
export const emailReminderSettingsKey = "email_reminder_settings";
export const REMINDER_INTERVAL_DAYS = 3;
export const REMINDER_MAX_ATTEMPTS = 3;
export const CUSTOMER_REMINDER_SUBJECT = "GramerBazaar-এ নতুন পণ্য দেখুন!";
export const VENDOR_REMINDER_SUBJECT = "GramerBazaar-এ আপনার ব্যবসা শুরু করুন!";
export type ReminderAudience = "CUSTOMER" | "VENDOR";

const settingsSchema = z.object({ customerEnabled: z.boolean(), vendorEnabled: z.boolean() });
export type EmailReminderSettings = z.infer<typeof settingsSchema>;
export const defaultEmailReminderSettings: EmailReminderSettings = { customerEnabled: false, vendorEnabled: false };

export function parseEmailReminderSettings(value: string | null | undefined): EmailReminderSettings {
  if (!value) return defaultEmailReminderSettings;
  try { return { ...defaultEmailReminderSettings, ...settingsSchema.partial().parse(JSON.parse(value)) }; } catch { return defaultEmailReminderSettings; }
}

export async function loadEmailReminderSettings(prisma: PrismaClient) {
  return parseEmailReminderSettings((await prisma.siteSetting.findUnique({ where: { key: emailReminderSettingsKey }, select: { value: true } }))?.value);
}

export async function saveEmailReminderSettings(prisma: PrismaClient, settings: EmailReminderSettings) {
  const value = JSON.stringify(settingsSchema.parse(settings));
  await prisma.siteSetting.upsert({ where: { key: emailReminderSettingsKey }, update: { value }, create: { key: emailReminderSettingsKey, value } });
}

const CYCLE_MS = REMINDER_INTERVAL_DAYS * 24 * 60 * 60 * 1000;
/** The 3-day cycle a moment belongs to: at most one reminder per person per cycle. */
export const reminderCycle = (now = new Date()) => String(Math.floor(now.getTime() / CYCLE_MS));
export const nextReminderCycleStart = (now = new Date()) => new Date((Math.floor(now.getTime() / CYCLE_MS) + 1) * CYCLE_MS);

/** Whether real emails may go out from this deployment (production, or an explicit override). */
export function reminderSendingAllowed(env: NodeJS.ProcessEnv = process.env) {
  return env.VERCEL_ENV === "production" || env.EMAIL_REMINDERS_ALLOW_SEND === "true";
}

const TEST_DOMAINS = /(^|\.)(example\.(com|org|net)|test|invalid|local|localhost|mailinator\.com|test\.com)$/i;
/** Test / placeholder addresses never get reminders. */
export function isTestEmail(email: string) {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  if (!domain) return true;
  return TEST_DOMAINS.test(domain) || /\+test/.test(local) || /^test([._+-]|\d|$)/.test(local) || /^(demo|dummy|fake|sample)([._+-]|\d|$)/.test(local);
}

/** Who is due (account-level rules; test addresses are filtered after the query). */
export function customerReminderWhere() {
  return { role: "CUSTOMER" as const, isActive: true, deletedAt: null, isGuest: false, emailVerified: { not: null }, marketingEmailsEnabled: true, email: { not: null } };
}
export function vendorReminderWhere() {
  return { role: "VENDOR" as const, isActive: true, deletedAt: null, isGuest: false, emailVerified: { not: null }, marketingEmailsEnabled: true, email: { not: null }, vendor: { is: { engagementEmailsEnabled: true } } };
}

type NewProduct = { name: string; slug: string; price: number };

export function buildCustomerReminder(input: { name: string; userId: string; email: string; products: NewProduct[] }, base = siteUrl(), t: Translate = createTranslator("bn")) {
  const token = createMarketingUnsubscribeToken(input.userId, input.email);
  const unsubscribePage = `${base}/unsubscribe?token=${encodeURIComponent(token)}`;
  const oneClick = `${base}/api/marketing/unsubscribe?token=${encodeURIComponent(token)}`;
  const shop = `${base}/?utm_source=email&utm_campaign=reminder-customer#new-arrivals`;
  const hi = t("Hi {name},", { name: input.name });
  const intro = t("New products arrived on GramerBazaar. Take a look at what is new this week.");
  const list = input.products.map((product) => `<li style="margin:0 0 6px"><a href="${escapeEmailHtml(`${base}/products/${product.slug}?utm_source=email&utm_campaign=reminder-customer`)}" style="color:#0f6b46">${escapeEmailHtml(product.name)}</a> — ${escapeEmailHtml(formatCurrency(product.price))}</li>`).join("");
  const html = emailLayout({
    preheader: intro, lang: t.locale,
    bodyHtml: `<div style="font-family:${emailFont(t)}"><p style="margin:0 0 14px">${escapeEmailHtml(hi)}</p><p style="margin:0 0 14px">${escapeEmailHtml(intro)}</p>${list ? `<ul style="padding-left:18px;margin:0 0 14px">${list}</ul>` : ""}${emailButton(shop, t("See new products"))}</div>`,
    footerHtml: `${t("You receive this because you have a GramerBazaar account and marketing emails are on.")} <a href="${escapeEmailHtml(unsubscribePage)}" style="color:#5b6b7a">${t("Unsubscribe")}</a>.`
  });
  const text = [hi, "", intro, "", ...input.products.map((product) => `• ${product.name} — ${formatCurrency(product.price)}: ${base}/products/${product.slug}`), "", `${t("See new products")}: ${shop}`, "", `${t("Unsubscribe")}: ${unsubscribePage}`].join("\n");
  return { html, text, unsubscribeUrl: oneClick };
}

export function buildVendorReminder(input: { name: string; storeName: string; vendorId: string; productCount: number }, base = siteUrl(), t: Translate = createTranslator("bn")) {
  const token = emailOptOutToken("vendor-engagement", input.vendorId);
  const optOut = `${base}/vendor/email-preferences?token=${encodeURIComponent(token)}`;
  const addProduct = `${base}/vendor/products/new?utm_source=email&utm_campaign=reminder-vendor`;
  const hi = t("Hi {name},", { name: input.name });
  const intro = input.productCount
    ? t("Customers across Bangladesh are shopping on GramerBazaar. Add more products to {store} to reach them.", { store: input.storeName })
    : t("Your store {store} is ready. Add your first product today and start selling on GramerBazaar.", { store: input.storeName });
  const html = emailLayout({
    preheader: intro, lang: t.locale,
    bodyHtml: `<div style="font-family:${emailFont(t)}"><p style="margin:0 0 14px">${escapeEmailHtml(hi)}</p><p style="margin:0 0 14px">${escapeEmailHtml(intro)}</p>${emailButton(addProduct, t("Add Product"))}<p style="margin:0;color:#5b6b7a;font-size:13px">${t("Tip: products with 3+ clear photos and a short list of features sell faster.")}</p></div>`,
    footerHtml: `${t("You get this email as a seller on GramerBazaar.")} <a href="${escapeEmailHtml(optOut)}" style="color:#5b6b7a">${t("Stop these emails")}</a>.`
  });
  const text = [hi, "", intro, "", `${t("Add Product")}: ${addProduct}`, "", `${t("Stop these emails")}: ${optOut}`].join("\n");
  return { html, text, unsubscribeUrl: `${base}/api/vendor/email-preferences?token=${encodeURIComponent(token)}` };
}

export type ReminderSender = typeof sendMarketingEmail;

async function newestProducts(prisma: PrismaClient): Promise<NewProduct[]> {
  const rows = await prisma.product.findMany({ where: { status: "ACTIVE", isApproved: true, isActive: true, deletedAt: null }, orderBy: { createdAt: "desc" }, take: 6, select: { name: true, slug: true, price: true } });
  return rows.map((row) => ({ name: row.name, slug: row.slug, price: Number(row.price) }));
}

/** Log states that mean "this person is done for this cycle" (never sent again in the same cycle). */
export const FINAL_REMINDER_STATUSES = ["SENT", "SKIPPED", "DRY_RUN", "UNKNOWN"] as const;
/** A claimed send older than this was interrupted (function timeout, crash or redeploy). */
export const STALE_SENDING_MS = 15 * 60 * 1000;
/** A failed send waits this long before the next attempt. */
export const RETRY_AFTER_MS = 30 * 60 * 1000;

/**
 * Whether a repeated send can never reach the inbox twice: Resend drops a second request with the same
 * idempotency key (one key per person, audience and cycle). Plain SMTP has no such guarantee.
 */
export function reminderSendIsIdempotent(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.RESEND_API_KEY && env.MARKETING_EMAIL_FROM);
}

/** Who still needs this cycle's reminder: no final row, not out of attempts, not claimed, not waiting to retry. */
export function dueReminderWhere(audience: ReminderAudience, cycle: string, now: Date) {
  return {
    ...(audience === "CUSTOMER" ? customerReminderWhere() : vendorReminderWhere()),
    emailReminderLogs: { none: { audience, cycleKey: cycle, OR: [
      { status: { in: [...FINAL_REMINDER_STATUSES, "SENDING"] } },
      { attempts: { gte: REMINDER_MAX_ATTEMPTS } },
      { status: "FAILED", updatedAt: { gt: new Date(now.getTime() - RETRY_AFTER_MS) } }
    ] } }
  };
}

/**
 * Interrupted sends (claimed SENDING but never finished). If the provider is idempotent they are
 * retried with the same idempotency key, so the person still gets exactly one email. Over plain SMTP the outcome is
 * unknown (the email may already have gone out), so they are closed as UNKNOWN and never resent: no duplicates.
 * Recovered rows go back to PENDING (the interrupted attempt still counts toward the 3-attempt limit).
 */
export async function recoverInterruptedReminders(prisma: PrismaClient, now = new Date(), idempotent = reminderSendIsIdempotent()) {
  const stale = { status: "SENDING", updatedAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) } };
  const result = idempotent
    ? await prisma.emailReminderLog.updateMany({ where: stale, data: { status: "PENDING", error: "Interrupted; retried with the same idempotency key." } })
    : await prisma.emailReminderLog.updateMany({ where: stale, data: { status: "UNKNOWN", error: "Interrupted; not resent to avoid a duplicate (SMTP)." } });
  return result.count;
}

type RunOptions = { emailConfigured?: boolean; now?: Date; limit?: number; send?: ReminderSender; allowSend?: boolean; timeBudgetMs?: number; concurrency?: number; batchSize?: number; idempotent?: boolean; translate?: (email: string) => Promise<Translate> };

/**
 * One run of the hourly reminder job. Works through everyone due for this 3-day cycle in batches, sending a few
 * emails at a time, until nobody is left or the time budget is used up; the next hourly run continues. With 72 runs
 * per cycle this covers many thousands of accounts. Each person is claimed atomically before sending (unique row per
 * person, audience and cycle), so overlapping runs can never send twice.
 */
export async function runEmailReminders(prisma: PrismaClient, options: RunOptions = {}) {
  const startedAt = Date.now();
  const now = options.now ?? new Date();
  const settings = await loadEmailReminderSettings(prisma);
  const cycle = reminderCycle(now);
  const allowSend = options.allowSend ?? reminderSendingAllowed();
  const send = options.send ?? sendMarketingEmail;
  const budget = options.timeBudgetMs ?? 240_000;
  const concurrency = Math.max(1, options.concurrency ?? 5);
  const batchSize = options.batchSize ?? 200;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const result = { cycle, dryRun: !allowSend, recovered: 0, finished: true, customers: { sent: 0, failed: 0, skipped: 0, dryRun: 0, remaining: 0 }, vendors: { sent: 0, failed: 0, skipped: 0, dryRun: 0, remaining: 0 } };
  if (!settings.customerEnabled && !settings.vendorEnabled) return { status: "DISABLED" as const, ...result };
  // No email provider configured: claim nobody, so no retry attempts are wasted before it is set up.
  if (allowSend && !(options.emailConfigured ?? isMarketingEmailConfigured())) return { status: "EMAIL_NOT_CONFIGURED" as const, ...result, finished: false };
  const idempotent = options.idempotent ?? reminderSendIsIdempotent();
  const translate = options.translate ?? emailTranslator;
  result.recovered = await recoverInterruptedReminders(prisma, now, idempotent);
  const products = settings.customerEnabled ? await newestProducts(prisma) : [];
  const outOfTime = () => Date.now() - startedAt > budget;

  for (const audience of ["CUSTOMER", "VENDOR"] as const) {
    if (audience === "CUSTOMER" ? !settings.customerEnabled : !settings.vendorEnabled) continue;
    const counter = audience === "CUSTOMER" ? result.customers : result.vendors;
    const seen = new Set<string>();
    let handled = 0;
    while (!outOfTime() && handled < limit) {
      const users = (await prisma.user.findMany({
        where: { ...dueReminderWhere(audience, cycle, now), ...(seen.size ? { id: { notIn: [...seen].slice(-batchSize * 2) } } : {}) },
        orderBy: { id: "asc" }, take: Math.min(batchSize, limit - handled),
        select: { id: true, name: true, firstName: true, email: true, vendor: { select: { id: true, name: true, _count: { select: { products: true } } } } }
      })).filter((user) => !seen.has(user.id));
      if (!users.length) break;
      users.forEach((user) => seen.add(user.id));
      handled += users.length;
      let index = 0;
      const worker = async () => {
        while (index < users.length && !outOfTime()) {
          const user = users[index++];
          const outcome = await remindOne(prisma, { audience, cycle, user, products, allowSend, send, idempotent, translate });
          if (outcome !== "claimed-elsewhere") counter[outcome] += 1;
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, users.length) }, worker));
    }
    counter.remaining = await prisma.user.count({ where: dueReminderWhere(audience, cycle, now) });
    if (counter.remaining) result.finished = false;
  }
  return { status: "OK" as const, ...result };
}

type ReminderUser = { id: string; name: string | null; firstName: string | null; email: string | null; vendor: { id: string; name: string; _count: { products: number } } | null };

/** Claim, then send (or skip / dry-run) one person's reminder for this cycle. */
async function remindOne(prisma: PrismaClient, input: { audience: ReminderAudience; cycle: string; user: ReminderUser; products: NewProduct[]; allowSend: boolean; send: ReminderSender; idempotent: boolean; translate: (email: string) => Promise<Translate> }): Promise<"sent" | "failed" | "skipped" | "dryRun" | "claimed-elsewhere"> {
  const { audience, cycle, user } = input;
  const email = (user.email ?? "").trim().toLowerCase();
  const log = await prisma.emailReminderLog.upsert({
    where: { audience_userId_cycleKey: { audience, userId: user.id, cycleKey: cycle } },
    create: { audience, userId: user.id, cycleKey: cycle, recipient: email, status: "PENDING" },
    update: {}
  });
  // Atomic claim: only one run can move this row to SENDING.
  const claimed = await prisma.emailReminderLog.updateMany({ where: { id: log.id, status: { in: ["PENDING", "FAILED"] }, attempts: { lt: REMINDER_MAX_ATTEMPTS } }, data: { status: "SENDING", attempts: { increment: 1 }, error: null } });
  if (claimed.count !== 1) return "claimed-elsewhere";
  if (!email || isTestEmail(email) || (audience === "VENDOR" && !user.vendor)) {
    await prisma.emailReminderLog.update({ where: { id: log.id }, data: { status: "SKIPPED", error: !email || isTestEmail(email) ? "Test address" : "No store" } });
    return "skipped";
  }
  if (!input.allowSend) {
    await prisma.emailReminderLog.update({ where: { id: log.id }, data: { status: "DRY_RUN", error: "Not production: nothing was sent." } });
    return "dryRun";
  }
  try {
    const t = await input.translate(email);
    const name = user.firstName?.trim() || user.name?.trim() || (audience === "VENDOR" ? user.vendor!.name : t("there"));
    const message = audience === "CUSTOMER"
      ? buildCustomerReminder({ name, userId: user.id, email, products: input.products }, siteUrl(), t)
      : buildVendorReminder({ name, storeName: user.vendor!.name, vendorId: user.vendor!.id, productCount: user.vendor!._count.products }, siteUrl(), t);
    const trackingId = `er_${randomBytes(16).toString("base64url")}`;
    // Same key on every retry in this cycle: an idempotent provider delivers it once.
    await input.send({ to: email, subject: audience === "CUSTOMER" ? CUSTOMER_REMINDER_SUBJECT : VENDOR_REMINDER_SUBJECT, html: message.html, text: message.text, idempotencyKey: `email-reminder-${audience}-${user.id}-${cycle}`, marketingEmailId: trackingId, unsubscribeUrl: message.unsubscribeUrl });
    await prisma.emailReminderLog.update({ where: { id: log.id }, data: { status: "SENT", sentAt: new Date() } });
    return "sent";
  } catch (error) {
    // "unknown" = the provider may have accepted it; resending could duplicate unless the provider is idempotent.
    const unknownOutcome = error instanceof MarketingDeliveryError && error.outcome === "unknown" && !input.idempotent;
    const message = error instanceof MarketingDeliveryError || error instanceof Error ? error.message : "Delivery failed.";
    await prisma.emailReminderLog.update({ where: { id: log.id }, data: { status: unknownOutcome ? "UNKNOWN" : "FAILED", error: message.slice(0, 300) } });
    return "failed";
  }
}

/** Admin page numbers. */
export async function emailReminderStats(prisma: PrismaClient) {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const stat = async (audience: ReminderAudience) => {
    const cycle = reminderCycle();
    const [sent, failed, lastSent, eligible, unsubscribed, remaining, unknown] = await Promise.all([
      prisma.emailReminderLog.count({ where: { audience, status: "SENT", sentAt: { gte: since } } }),
      prisma.emailReminderLog.count({ where: { audience, status: "FAILED", updatedAt: { gte: since } } }),
      prisma.emailReminderLog.findFirst({ where: { audience, status: "SENT" }, orderBy: { sentAt: "desc" }, select: { sentAt: true } }),
      prisma.user.count({ where: audience === "CUSTOMER" ? customerReminderWhere() : vendorReminderWhere() }),
      audience === "CUSTOMER"
        ? prisma.user.count({ where: { role: "CUSTOMER", isGuest: false, deletedAt: null, marketingEmailsEnabled: false } })
        : prisma.vendor.count({ where: { OR: [{ engagementEmailsEnabled: false }, { user: { marketingEmailsEnabled: false } }] } }),
      prisma.user.count({ where: dueReminderWhere(audience, cycle, new Date()) }),
      prisma.emailReminderLog.count({ where: { audience, status: "UNKNOWN", updatedAt: { gte: since } } })
    ]);
    return { sent, failed, lastSentAt: lastSent?.sentAt ?? null, eligible, unsubscribed, remaining, unknown };
  };
  const [customers, vendors] = await Promise.all([stat("CUSTOMER"), stat("VENDOR")]);
  return { customers, vendors };
}
