import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { emailButton, emailLayout, emailOptOutToken, escapeEmailHtml } from "@/lib/email-layout";
import { MarketingDeliveryError, sendMarketingEmail } from "@/lib/marketing-resend";
import { siteUrl } from "@/lib/seo";

/**
 * Weekly vendor engagement emails (Admin → Marketing → Vendor Engagement).
 * Every 7 days each approved, active vendor gets one email (primary sign-in email + verified secondary
 * notification email) with their store name and product count and an "Open Vendor Dashboard" button.
 * The button goes through /api/email/click/<id> (counts the click) to /vendor; signed-out vendors are sent
 * to /login?callbackUrl=/vendor by the dashboard and come back after signing in.
 */

export const vendorEngagementSettingsKey = "vendor_engagement_settings";
export const engagementSubjects = [
  "Did you receive new inventory this week?",
  "Add new products to GramerBazaar today.",
  "Keep your store active and reach more customers.",
  "Your customers are waiting for new arrivals."
] as const;

const settingsSchema = z.object({ enabled: z.boolean(), intervalDays: z.number().int().min(1).max(60) });
export type VendorEngagementSettings = z.infer<typeof settingsSchema>;
export const defaultVendorEngagementSettings: VendorEngagementSettings = { enabled: false, intervalDays: 7 };

export function parseVendorEngagementSettings(value: string | null | undefined): VendorEngagementSettings {
  if (!value) return defaultVendorEngagementSettings;
  try {
    return { ...defaultVendorEngagementSettings, ...settingsSchema.partial().parse(JSON.parse(value)) };
  } catch {
    return defaultVendorEngagementSettings;
  }
}

export async function loadVendorEngagementSettings(prisma: PrismaClient) {
  return parseVendorEngagementSettings((await prisma.siteSetting.findUnique({ where: { key: vendorEngagementSettingsKey }, select: { value: true } }))?.value);
}

export async function saveVendorEngagementSettings(prisma: PrismaClient, settings: VendorEngagementSettings) {
  const value = JSON.stringify(settingsSchema.parse(settings));
  await prisma.siteSetting.upsert({ where: { key: vendorEngagementSettingsKey }, update: { value }, create: { key: vendorEngagementSettingsKey, value } });
}

/** The subject rotates weekly so vendors do not see the same line every time. */
export function subjectForWeek(now = new Date()) {
  const week = Math.floor(now.getTime() / (7 * 24 * 60 * 60 * 1000));
  return engagementSubjects[week % engagementSubjects.length];
}

export const newTrackingId = (prefix: "ve" | "rr") => `${prefix}_${randomBytes(18).toString("base64url")}`;

export type EngagementContent = { vendorName: string; storeName: string; productCount: number; activeCount: number; pendingCount: number; subject: string; trackingId: string; vendorId: string };

export function buildEngagementEmail(content: EngagementContent, base = siteUrl()) {
  const click = `${base}/api/email/click/${content.trackingId}`;
  const pixel = `${base}/api/email/open/${content.trackingId}`;
  const optOut = `${base}/vendor/email-preferences?token=${encodeURIComponent(emailOptOutToken("vendor-engagement", content.vendorId))}`;
  const countLine = content.productCount === 0
    ? "Your store has no products yet. Add your first product — it only takes a few minutes."
    : `Your store has ${content.productCount} product${content.productCount === 1 ? "" : "s"}${content.activeCount !== content.productCount ? ` (${content.activeCount} live${content.pendingCount ? `, ${content.pendingCount} waiting for approval` : ""})` : ""}.`;
  const intro = "Fresh listings help customers find your store. If new stock arrived this week, add it now so shoppers across Bangladesh can see it.";
  const html = emailLayout({
    preheader: `${content.storeName}: ${countLine}`,
    pixelUrl: pixel,
    bodyHtml: `<p style="margin:0 0 14px">Hi ${escapeEmailHtml(content.vendorName)},</p>
<p style="margin:0 0 14px">${escapeEmailHtml(intro)}</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border:1px solid #dfe7ee;border-radius:10px;background:#f8fbfd"><tr><td style="padding:14px 16px;font-family:Arial,sans-serif;font-size:14px;line-height:1.6">
<strong>Store:</strong> ${escapeEmailHtml(content.storeName)}<br><strong>Products:</strong> ${content.productCount}${content.productCount ? ` (${content.activeCount} live)` : ""}</td></tr></table>
<p style="margin:14px 0 0">${escapeEmailHtml(countLine)}</p>
${emailButton(click, "Open Vendor Dashboard")}
<p style="margin:0;color:#5b6b7a;font-size:13px">Tip: products with 3+ clear photos and a short list of features sell faster.</p>`,
    footerHtml: `You get this weekly email as a seller on GramerBazaar. <a href="${escapeEmailHtml(optOut)}" style="color:#5b6b7a">Stop these weekly emails</a>.`
  });
  const text = `Hi ${content.vendorName},\n\n${intro}\n\nStore: ${content.storeName}\nProducts: ${content.productCount}\n${countLine}\n\nOpen Vendor Dashboard: ${click}\n\nStop these weekly emails: ${optOut}`;
  return { html, text, unsubscribeUrl: `${base}/api/vendor/email-preferences?token=${encodeURIComponent(emailOptOutToken("vendor-engagement", content.vendorId))}` };
}

export type EngagementSender = typeof sendMarketingEmail;

export async function recipientsForVendor(vendor: { secondaryNotificationEmail: string | null; secondaryNotificationEmailVerifiedAt: Date | null; user: { email: string | null } }) {
  const emails = [vendor.user.email, vendor.secondaryNotificationEmailVerifiedAt ? vendor.secondaryNotificationEmail : null]
    .filter((email): email is string => Boolean(email)).map((email) => email.trim().toLowerCase());
  return [...new Set(emails)];
}

/** One run: vendors whose last engagement email is at least `intervalDays` old. Claims each vendor first, so overlapping runs never double-send. */
export async function runVendorEngagement(prisma: PrismaClient, options: { now?: Date; limit?: number; send?: EngagementSender; force?: boolean } = {}) {
  const now = options.now ?? new Date();
  const settings = await loadVendorEngagementSettings(prisma);
  if (!settings.enabled && !options.force) return { status: "DISABLED" as const, vendors: 0, sent: 0, failed: 0 };
  const cutoff = new Date(now.getTime() - settings.intervalDays * 24 * 60 * 60 * 1000 + 60 * 60 * 1000);
  const due = { isApproved: true, engagementEmailsEnabled: true, user: { isActive: true, email: { not: null } }, OR: [{ lastEngagementEmailAt: null }, { lastEngagementEmailAt: { lte: cutoff } }] };
  const vendors = await prisma.vendor.findMany({
    where: due, orderBy: { lastEngagementEmailAt: { sort: "asc", nulls: "first" } }, take: options.limit ?? 100,
    select: { id: true, name: true, secondaryNotificationEmail: true, secondaryNotificationEmailVerifiedAt: true, user: { select: { name: true, email: true } } }
  });
  const send = options.send ?? sendMarketingEmail;
  const subject = subjectForWeek(now);
  let sent = 0;
  let failed = 0;
  for (const vendor of vendors) {
    const claimed = await prisma.vendor.updateMany({ where: { id: vendor.id, ...due }, data: { lastEngagementEmailAt: now } });
    if (claimed.count !== 1) continue;
    const [productCount, activeCount, pendingCount] = await Promise.all([
      prisma.product.count({ where: { vendorId: vendor.id } }),
      prisma.product.count({ where: { vendorId: vendor.id, approvalStatus: "APPROVED", status: "ACTIVE", isActive: true } }),
      prisma.product.count({ where: { vendorId: vendor.id, approvalStatus: "PENDING" } })
    ]);
    for (const recipient of await recipientsForVendor(vendor)) {
      const trackingId = newTrackingId("ve");
      const email = buildEngagementEmail({ vendorName: vendor.user.name?.trim() || vendor.name, storeName: vendor.name, productCount, activeCount, pendingCount, subject, trackingId, vendorId: vendor.id });
      const record = await prisma.vendorEngagementEmail.create({ data: { vendorId: vendor.id, recipient, subject, productCount, trackingId, status: "SENDING", sentAt: now } });
      try {
        await send({ to: recipient, subject, html: email.html, text: email.text, idempotencyKey: `vendor-engagement-${trackingId}`, marketingEmailId: trackingId, unsubscribeUrl: email.unsubscribeUrl });
        await prisma.vendorEngagementEmail.update({ where: { id: record.id }, data: { status: "SENT" } });
        sent += 1;
      } catch (error) {
        const message = error instanceof MarketingDeliveryError || error instanceof Error ? error.message : "Delivery failed.";
        await prisma.vendorEngagementEmail.update({ where: { id: record.id }, data: { status: "FAILED", error: message.slice(0, 300) } });
        failed += 1;
      }
    }
  }
  return { status: "OK" as const, vendors: vendors.length, sent, failed };
}

export async function vendorEngagementStats(prisma: PrismaClient, from: Date) {
  const where = { sentAt: { gte: from }, status: "SENT" };
  const [sent, opened, clicked, failed] = await Promise.all([
    prisma.vendorEngagementEmail.count({ where }),
    prisma.vendorEngagementEmail.count({ where: { ...where, openedAt: { not: null } } }),
    prisma.vendorEngagementEmail.count({ where: { ...where, clickedAt: { not: null } } }),
    prisma.vendorEngagementEmail.count({ where: { sentAt: { gte: from }, status: "FAILED" } })
  ]);
  return { sent, opened, clicked, failed, openRate: sent ? opened / sent : 0, clickRate: sent ? clicked / sent : 0 };
}
