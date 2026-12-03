/**
 * Admin → Marketing → Email Campaigns / Push Notifications.
 * A campaign (email, push or both) goes to an audience segment once or on a schedule
 * (daily, weekly, bi-weekly, monthly). Runs are processed in batches by the marketing cron and the
 * "Send now" button; every recipient is sent at most once per run (MarketingEmail dedupe key).
 * Emails only go to customers who did not unsubscribe, with an unsubscribe link and List-Unsubscribe.
 */
import { prisma } from "@/lib/prisma";
import { audienceMembers, AUDIENCES, type Audience } from "@/lib/audiences";
import { createMarketingUnsubscribeToken } from "@/lib/marketing-unsubscribe";
import { sendMarketingEmail } from "@/lib/marketing-resend";
import { pushToSubscribers, pushToUser } from "@/lib/push";
import { createTranslator, type Translate } from "@/lib/i18n/translate";
import { emailFont, emailLang, emailTranslator } from "@/lib/i18n/email";

export const CAMPAIGN_CHANNELS = ["EMAIL", "PUSH", "BOTH"] as const;
export const CAMPAIGN_FREQUENCIES = ["ONCE", "DAILY", "WEEKLY", "BIWEEKLY", "MONTHLY"] as const;
export const CAMPAIGN_AUDIENCES = [...AUDIENCES, "ALL_SUBSCRIBERS"] as const;
export type CampaignFrequency = (typeof CAMPAIGN_FREQUENCIES)[number];

export function nextRunAfter(frequency: string, from: Date) {
  const next = new Date(from);
  switch (frequency) {
    case "DAILY": next.setUTCDate(next.getUTCDate() + 1); return next;
    case "WEEKLY": next.setUTCDate(next.getUTCDate() + 7); return next;
    case "BIWEEKLY": next.setUTCDate(next.getUTCDate() + 14); return next;
    case "MONTHLY": next.setUTCMonth(next.getUTCMonth() + 1); return next;
    default: return null;
  }
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function trackedUrl(base: URL, url: string | null | undefined, campaignId: string, medium: "email" | "push") {
  const target = new URL(url && (url.startsWith("/") || url.startsWith("https://")) ? url : "/", base);
  target.searchParams.set("utm_source", medium);
  target.searchParams.set("utm_campaign", `campaign-${campaignId.slice(-8)}`);
  return target.toString();
}

function emailContent(base: URL, campaign: { id: string; subject: string; body: string; ctaLabel: string | null; ctaUrl: string | null }, userId: string, email: string, t: Translate = createTranslator("en")) {
  const token = createMarketingUnsubscribeToken(userId, email);
  const unsubscribePage = new URL("/unsubscribe", base);
  unsubscribePage.searchParams.set("token", token);
  const oneClick = new URL("/api/marketing/unsubscribe", base);
  oneClick.searchParams.set("token", token);
  const preferences = new URL("/account/marketing-preferences", base).toString();
  const cta = trackedUrl(base, campaign.ctaUrl, campaign.id, "email");
  const paragraphs = campaign.body.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  return {
    subject: campaign.subject,
    unsubscribeUrl: oneClick.toString(),
    text: `${paragraphs.join("\n\n")}\n\n${campaign.ctaLabel ?? t("Shop now")}: ${cta}\n\n${t("Manage preferences")}: ${preferences}\n${t("Unsubscribe")}: ${unsubscribePage}`,
    html: `<div lang="${emailLang(t)}" style="font-family:${emailFont(t)};max-width:560px">${paragraphs.map((part) => `<p>${escapeHtml(part).replace(/\n/g, "<br/>")}</p>`).join("")}<p style="margin:20px 0"><a href="${escapeHtml(cta)}" style="background:#0f6b46;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block">${escapeHtml(campaign.ctaLabel ?? t("Shop now"))}</a></p><p style="font-size:12px;color:#666">${t("You receive this because you have a GramerBazaar account and marketing emails are on.")} <a href="${escapeHtml(preferences)}">${t("Manage preferences")}</a> · <a href="${escapeHtml(unsubscribePage.toString())}">${t("Unsubscribe")}</a></p></div>`
  };
}

/** Process up to `budget` recipients of one campaign's current run. Returns true when the run is finished. */
export async function processCampaign(campaignId: string, budget = 200) {
  const campaign = await prisma.marketingCampaign.findUnique({ where: { id: campaignId } });
  if (!campaign || !campaign.nextRunAt) return true;
  const base = new URL(process.env.NEXTAUTH_URL ?? "https://gramerbazaar.com");
  const runKey = campaign.nextRunAt.toISOString();
  const run = await prisma.marketingCampaignRun.upsert({
    where: { campaignId_runKey: { campaignId, runKey } },
    create: { campaignId, runKey },
    update: {}
  });
  if (run.status === "DONE") return true;
  const wantsEmail = campaign.channel === "EMAIL" || campaign.channel === "BOTH";
  const wantsPush = campaign.channel === "PUSH" || campaign.channel === "BOTH";
  const pushMessage = { title: campaign.subject, body: campaign.body.replace(/\s+/g, " ").slice(0, 180), url: trackedUrl(base, campaign.ctaUrl, campaign.id, "push"), tag: `campaign-${campaign.id}` };
  let emailsSent = 0;
  let pushSent = 0;
  let skipped = 0;
  let failed = 0;
  let cursor = run.cursor;
  let done = false;

  if (campaign.audience === "ALL_SUBSCRIBERS") {
    // Every browser that allowed notifications (signed in or not). Push only.
    const result = await pushToSubscribers(pushMessage, { afterId: cursor, limit: budget });
    pushSent = result.sent;
    cursor = result.lastId ?? cursor;
    done = result.done;
  } else {
    const audience = AUDIENCES.find((value) => value === campaign.audience) as Audience | undefined;
    if (!audience) return true;
    const members = await audienceMembers(audience, { limit: budget, afterUserId: cursor ?? null, marketableOnly: !wantsPush });
    for (const member of members) {
      cursor = member.userId;
      if (wantsEmail && member.marketingEmailsEnabled) {
        const deduplicationKey = `campaign:${campaign.id}:${runKey}:${member.userId}`;
        const existing = await prisma.marketingEmail.findUnique({ where: { deduplicationKey }, select: { acceptedAt: true } });
        if (existing?.acceptedAt) {
          skipped++;
        } else {
          try {
            const record = await prisma.marketingEmail.upsert({
              where: { deduplicationKey },
              create: { userId: member.userId, campaign: `CAMPAIGN:${campaign.id}`, deduplicationKey, recipientEmail: member.email },
              update: {}
            });
            const providerEmailId = await sendMarketingEmail({ ...emailContent(base, campaign, member.userId, member.email, await emailTranslator(member.email)), to: member.email, idempotencyKey: deduplicationKey.slice(0, 256), marketingEmailId: record.id });
            await prisma.marketingEmail.update({ where: { id: record.id }, data: { providerEmailId, acceptedAt: new Date() } }).catch(() => undefined);
            emailsSent++;
          } catch (error) {
            failed++;
            console.error("Campaign email failed.", { campaignId, userId: member.userId, error });
          }
        }
      } else if (wantsEmail) {
        skipped++;
      }
      if (wantsPush) pushSent += await pushToUser(member.userId, pushMessage);
    }
    done = members.length < budget;
  }

  const finished = await prisma.marketingCampaignRun.update({
    where: { id: run.id },
    data: {
      cursor, emailsSent: { increment: emailsSent }, pushSent: { increment: pushSent }, skipped: { increment: skipped }, failed: { increment: failed },
      ...(done ? { status: "DONE", finishedAt: new Date() } : {})
    }
  });
  if (done) {
    const next = nextRunAfter(campaign.frequency, campaign.nextRunAt);
    await prisma.marketingCampaign.update({
      where: { id: campaign.id },
      data: { lastRunAt: new Date(), nextRunAt: next, ...(next ? {} : { enabled: false }) }
    });
  }
  return done && Boolean(finished);
}

/** Cron / "Send now": work through due campaigns in batches until done or the time budget runs out. */
export async function runDueCampaigns(timeBudgetMs = 45_000) {
  const started = Date.now();
  const due = await prisma.marketingCampaign.findMany({ where: { enabled: true, nextRunAt: { lte: new Date() } }, orderBy: { nextRunAt: "asc" }, take: 20, select: { id: true } });
  let finished = 0;
  for (const campaign of due) {
    let done = false;
    while (!done && Date.now() - started < timeBudgetMs) done = await processCampaign(campaign.id, 100);
    if (done) finished++;
    if (Date.now() - started >= timeBudgetMs) break;
  }
  return { due: due.length, finished, incomplete: due.length - finished };
}
