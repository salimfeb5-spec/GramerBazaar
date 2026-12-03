import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { emailButton, emailLayout, emailOptOutToken, escapeEmailHtml } from "@/lib/email-layout";
import { MarketingDeliveryError, sendMarketingEmail } from "@/lib/marketing-resend";
import { accountNotificationEmails } from "@/lib/notification-recipients";
import { siteUrl } from "@/lib/seo";
import { newTrackingId } from "@/lib/vendor-engagement";
import { createTranslator, type Translate } from "@/lib/i18n/translate";
import { emailFont, emailTranslator } from "@/lib/i18n/email";

/**
 * Automatic review requests (Admin → Marketing → Review Requests).
 * 1, 3 or 7 days after an order is delivered, the customer gets "How was your purchase from GramerBazaar?"
 * with every product in the order and a Write a Review button. The button opens /review/<token>: the token
 * identifies customer, order and products, so there is nothing to search for. The token is random, stored
 * only as a SHA-256 hash, works once (a submission uses it up) and expires after 30 days.
 */

export const reviewRequestSettingsKey = "review_request_settings";
export const reviewDelayChoices = [1, 3, 7] as const;
export const reviewTokenLifetimeMs = 30 * 24 * 60 * 60 * 1000;
export const reviewSubject = "How was your purchase from GramerBazaar?";
/** Order statuses that mean the goods arrived (delivery confirmed, return window, payout stages). */
export const deliveredStatuses = ["DELIVERED", "RETURN_WINDOW_ACTIVE", "PAYOUT_READY", "PAID_OUT", "COMPLETED"] as const;

const settingsSchema = z.object({ enabled: z.boolean(), delayDays: z.union([z.literal(1), z.literal(3), z.literal(7)]) });
export type ReviewRequestSettings = z.infer<typeof settingsSchema>;
export const defaultReviewRequestSettings: ReviewRequestSettings = { enabled: false, delayDays: 1 };

export function parseReviewRequestSettings(value: string | null | undefined): ReviewRequestSettings {
  if (!value) return defaultReviewRequestSettings;
  try {
    return { ...defaultReviewRequestSettings, ...settingsSchema.partial().parse(JSON.parse(value)) };
  } catch {
    return defaultReviewRequestSettings;
  }
}

export async function loadReviewRequestSettings(prisma: PrismaClient) {
  return parseReviewRequestSettings((await prisma.siteSetting.findUnique({ where: { key: reviewRequestSettingsKey }, select: { value: true } }))?.value);
}

export async function saveReviewRequestSettings(prisma: PrismaClient, settings: ReviewRequestSettings) {
  const value = JSON.stringify(settingsSchema.parse(settings));
  await prisma.siteSetting.upsert({ where: { key: reviewRequestSettingsKey }, update: { value }, create: { key: reviewRequestSettingsKey, value } });
}

export const hashReviewToken = (token: string) => createHash("sha256").update(`review-request:${token}`).digest("hex");
export const newReviewToken = () => randomBytes(32).toString("base64url");
export const reviewTokenPattern = /^[A-Za-z0-9_-]{43}$/;

export type ReviewEmailItem = { name: string; image: string | null };

export function absoluteImage(image: string | null, base = siteUrl()) {
  if (!image) return null;
  try {
    const url = new URL(image, base);
    return url.protocol === "https:" || url.origin === new URL(base).origin ? url.toString() : null;
  } catch {
    return null;
  }
}

export function buildReviewRequestEmail(input: { customerName: string; orderNumber: string; items: ReviewEmailItem[]; token: string; trackingId: string; userId: string }, base = siteUrl(), t: Translate = createTranslator("en")) {
  const reviewUrl = `${base}/review/${input.token}`;
  const optOut = `${base}/review/email-preferences?token=${encodeURIComponent(emailOptOutToken("review-requests", input.userId))}`;
  const name = input.customerName.trim() || t("there");
  const rows = input.items.map((item) => {
    const image = absoluteImage(item.image, base);
    return `<tr><td style="padding:8px 12px 8px 0;width:72px;vertical-align:top">${image ? `<img src="${escapeEmailHtml(image)}" alt="" width="72" height="72" style="display:block;border-radius:8px;object-fit:cover;border:1px solid #dfe7ee">` : ""}</td><td style="padding:8px 0;font-family:${emailFont(t)};font-size:15px;vertical-align:middle"><strong>${escapeEmailHtml(item.name)}</strong><br><span style="color:#b25e00;font-size:18px;letter-spacing:2px">☆☆☆☆☆</span></td></tr>`;
  }).join("");
  const hi = t("Hi {name},", { name });
  const html = emailLayout({
    preheader: t("Order {orderNumber} — tell other shoppers what you think.", { orderNumber: input.orderNumber }),
    pixelUrl: `${base}/api/email/open/${input.trackingId}`,
    lang: t.locale,
    bodyHtml: `<div style="font-family:${emailFont(t)}"><p style="margin:0 0 14px">${escapeEmailHtml(hi)}</p>
<p style="margin:0 0 14px">${t("Thank you for shopping with GramerBazaar! We hope you love your purchase. Your review helps other shoppers and the independent sellers who made it.")}</p>
<p style="margin:0 0 6px;color:#5b6b7a;font-size:13px">${t("Order Number:")} <strong style="color:#172536">${escapeEmailHtml(input.orderNumber)}</strong></p>
<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse">${rows}</table>
${emailButton(reviewUrl, input.items.length > 1 ? t("Write Reviews") : t("Write a Review"))}
<p style="margin:0;color:#5b6b7a;font-size:13px">${t("It takes less than a minute — no need to sign in. This link works once and expires in 30 days.")}</p></div>`,
    footerHtml: `${t("You received this because you ordered from GramerBazaar.")} <a href="${escapeEmailHtml(optOut)}" style="color:#5b6b7a">${t("Don't ask me for reviews")}</a>.`
  });
  const text = `${hi}\n\n${t("Thank you for shopping with GramerBazaar! How was your purchase?")}\n\n${t("Order Number:")} ${input.orderNumber}\n${input.items.map((item) => `- ${item.name}`).join("\n")}\n\n${t("Write a review")}: ${reviewUrl}\n\n${t("Don't ask me for reviews")}: ${optOut}`;
  return { html, text, reviewUrl, unsubscribeUrl: `${base}/api/review-requests/email-preferences?token=${encodeURIComponent(emailOptOutToken("review-requests", input.userId))}` };
}

type Sender = typeof sendMarketingEmail;

/** Orders delivered `delayDays`+ days ago (and within the last 30 days) that have no review request yet. */
export async function runReviewRequests(prisma: PrismaClient, options: { now?: Date; limit?: number; send?: Sender; recipients?: (userId: string) => Promise<string[]> } = {}) {
  const now = options.now ?? new Date();
  const settings = await loadReviewRequestSettings(prisma);
  if (!settings.enabled) return { status: "DISABLED" as const, checked: 0, sent: 0, failed: 0, skipped: 0 };
  const deliveredBefore = new Date(now.getTime() - settings.delayDays * 24 * 60 * 60 * 1000);
  const orders = await prisma.order.findMany({
    where: {
      paymentStatus: "PAID",
      status: { in: [...deliveredStatuses] },
      deliveryMarkedAt: { lte: deliveredBefore, gte: new Date(now.getTime() - reviewTokenLifetimeMs) },
      reviewRequest: null,
      user: { isActive: true, reviewRequestEmailsEnabled: true }
    },
    orderBy: { deliveryMarkedAt: "asc" },
    take: options.limit ?? 50,
    select: {
      id: true, orderNumber: true, userId: true,
      user: { select: { name: true, firstName: true } },
      items: { select: { productId: true, productName: true, product: { select: { image: true } } } }
    }
  });
  const resolveRecipients = options.recipients ?? accountNotificationEmails;
  const send = options.send ?? sendMarketingEmail;
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  for (const order of orders) {
    const productIds = [...new Set(order.items.map((item) => item.productId))];
    const reviewed = new Set((await prisma.review.findMany({ where: { userId: order.userId, productId: { in: productIds } }, select: { productId: true } })).map((review) => review.productId));
    const items = productIds.filter((id) => !reviewed.has(id)).map((id) => {
      const item = order.items.find((row) => row.productId === id);
      return { name: item?.productName ?? "Your item", image: item?.product.image ?? null };
    });
    const token = newReviewToken();
    const trackingId = newTrackingId("rr");
    const recipients = items.length ? await resolveRecipients(order.userId) : [];
    let created;
    try {
      created = await prisma.reviewRequest.create({
        data: {
          orderId: order.id, userId: order.userId, tokenHash: hashReviewToken(token), trackingId, recipients,
          status: items.length ? (recipients.length ? "SENDING" : "SKIPPED") : "SKIPPED",
          error: items.length ? (recipients.length ? null : "No email address.") : "Every product is already reviewed.",
          expiresAt: new Date(now.getTime() + reviewTokenLifetimeMs)
        },
        select: { id: true, status: true }
      });
    } catch (error) {
      // Another run created it first (orderId is unique).
      if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") continue;
      throw error;
    }
    if (created.status === "SKIPPED") { skipped += 1; continue; }
    const emailContent = { customerName: order.user.firstName ?? order.user.name?.split(" ")[0] ?? "", orderNumber: order.orderNumber, items, token, trackingId, userId: order.userId };
    let delivered = 0;
    let lastError = "";
    for (const to of recipients) {
      try {
        const t = await emailTranslator(to);
        const email = buildReviewRequestEmail(emailContent, siteUrl(), t);
        await send({ to, subject: t(reviewSubject), html: email.html, text: email.text, idempotencyKey: `review-request-${trackingId}-${to}`, marketingEmailId: trackingId, unsubscribeUrl: email.unsubscribeUrl });
        delivered += 1;
      } catch (error) {
        lastError = error instanceof MarketingDeliveryError || error instanceof Error ? error.message : "Delivery failed.";
      }
    }
    await prisma.reviewRequest.update({
      where: { id: created.id },
      data: delivered ? { status: "SENT", sentAt: now, error: lastError ? lastError.slice(0, 300) : null } : { status: "FAILED", error: (lastError || "Delivery failed.").slice(0, 300) }
    });
    if (delivered) sent += 1; else failed += 1;
  }
  return { status: "OK" as const, checked: orders.length, sent, failed, skipped };
}

export async function reviewRequestStats(prisma: PrismaClient, from: Date) {
  const sentWhere = { status: "SENT", sentAt: { gte: from } };
  const [sent, opened, converted, reviews, failed] = await Promise.all([
    prisma.reviewRequest.count({ where: sentWhere }),
    prisma.reviewRequest.count({ where: { ...sentWhere, openedAt: { not: null } } }),
    prisma.reviewRequest.count({ where: { ...sentWhere, usedAt: { not: null } } }),
    prisma.reviewRequest.aggregate({ where: sentWhere, _sum: { reviewsSubmitted: true } }),
    prisma.reviewRequest.count({ where: { status: "FAILED", createdAt: { gte: from } } })
  ]);
  return { sent, opened, converted, reviews: reviews._sum.reviewsSubmitted ?? 0, failed, openRate: sent ? opened / sent : 0, conversionRate: sent ? converted / sent : 0 };
}

export type ReviewPageState =
  | { ok: false; reason: "INVALID" | "EXPIRED" | "USED" }
  | { ok: true; requestId: string; userId: string; customerName: string; orderNumber: string; products: Array<{ id: string; name: string; image: string | null; slug: string | null; alreadyReviewed: boolean }> };

/** Loads what the review page needs from the token alone. Marks the email as clicked. */
export async function loadReviewRequest(prisma: PrismaClient, token: string, now = new Date()): Promise<ReviewPageState> {
  if (!reviewTokenPattern.test(token)) return { ok: false, reason: "INVALID" };
  const request = await prisma.reviewRequest.findUnique({
    where: { tokenHash: hashReviewToken(token) },
    select: {
      id: true, userId: true, usedAt: true, expiresAt: true, clickedAt: true, openedAt: true,
      user: { select: { name: true, firstName: true } },
      order: { select: { orderNumber: true, userId: true, paymentStatus: true, status: true, items: { select: { productId: true, productName: true, product: { select: { name: true, image: true, slug: true } } } } } }
    }
  });
  if (!request || request.order.userId !== request.userId) return { ok: false, reason: "INVALID" };
  if (request.usedAt) return { ok: false, reason: "USED" };
  if (request.expiresAt <= now) return { ok: false, reason: "EXPIRED" };
  if (!request.clickedAt) await prisma.reviewRequest.update({ where: { id: request.id }, data: { clickedAt: now, openedAt: request.openedAt ?? now } }).catch(() => undefined);
  const productIds = [...new Set(request.order.items.map((item) => item.productId))];
  const reviewed = new Set((await prisma.review.findMany({ where: { userId: request.userId, productId: { in: productIds } }, select: { productId: true } })).map((review) => review.productId));
  return {
    ok: true, requestId: request.id, userId: request.userId, customerName: request.user.firstName ?? request.user.name?.split(" ")[0] ?? "", orderNumber: request.order.orderNumber,
    products: productIds.map((id) => {
      const item = request.order.items.find((row) => row.productId === id);
      return { id, name: item?.product.name ?? item?.productName ?? "Product", image: item?.product.image ?? null, slug: item?.product.slug ?? null, alreadyReviewed: reviewed.has(id) };
    })
  };
}

export const reviewSubmissionSchema = z.object({
  reviews: z.array(z.object({
    productId: z.string().min(1).max(100),
    rating: z.number().int().min(1).max(5),
    body: z.string().trim().max(2000).optional().default("")
  })).min(1).max(30)
});

/**
 * Saves the reviews and uses up the token in one transaction. Only products from that order, only once per
 * product (the existing one-review-per-customer-per-product rule), and only for a paid, delivered order.
 */
export async function submitReviewRequest(prisma: PrismaClient, token: string, input: z.infer<typeof reviewSubmissionSchema>, now = new Date()) {
  if (!reviewTokenPattern.test(token)) return { ok: false as const, status: 404, error: "This review link is not valid." };
  return prisma.$transaction(async (transaction) => {
    const request = await transaction.reviewRequest.findUnique({
      where: { tokenHash: hashReviewToken(token) },
      select: { id: true, userId: true, usedAt: true, expiresAt: true, order: { select: { userId: true, paymentStatus: true, status: true, items: { select: { productId: true } } } } }
    });
    if (!request || request.order.userId !== request.userId) return { ok: false as const, status: 404, error: "This review link is not valid." };
    if (request.usedAt) return { ok: false as const, status: 410, error: "This review link was already used. Thank you for your review!" };
    if (request.expiresAt <= now) return { ok: false as const, status: 410, error: "This review link has expired." };
    if (request.order.paymentStatus !== "PAID" || !(deliveredStatuses as readonly string[]).includes(request.order.status)) {
      return { ok: false as const, status: 403, error: "Reviews can be written once the order is delivered." };
    }
    const allowed = new Set(request.order.items.map((item) => item.productId));
    const unique = new Map(input.reviews.map((review) => [review.productId, review]));
    if ([...unique.keys()].some((productId) => !allowed.has(productId))) return { ok: false as const, status: 400, error: "That product is not in this order." };
    // Single use: claim the token before writing, so a double submit cannot create reviews twice.
    const claimed = await transaction.reviewRequest.updateMany({ where: { id: request.id, usedAt: null }, data: { usedAt: now } });
    if (claimed.count !== 1) return { ok: false as const, status: 410, error: "This review link was already used." };
    const existing = new Set((await transaction.review.findMany({ where: { userId: request.userId, productId: { in: [...unique.keys()] } }, select: { productId: true } })).map((review) => review.productId));
    const fresh = [...unique.values()].filter((review) => !existing.has(review.productId));
    if (fresh.length) {
      await transaction.review.createMany({
        data: fresh.map((review) => ({ userId: request.userId, productId: review.productId, rating: review.rating, body: review.body || null, status: "PENDING" as const })),
        skipDuplicates: true
      });
    }
    await transaction.reviewRequest.update({ where: { id: request.id }, data: { reviewsSubmitted: fresh.length } });
    return { ok: true as const, created: fresh.length, alreadyReviewed: unique.size - fresh.length };
  });
}
