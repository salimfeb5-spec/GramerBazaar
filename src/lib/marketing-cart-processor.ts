import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { cartFingerprint, cartReminderDueTimes } from "@/lib/marketing-cart-schedule";
import { reserveMarketingItem } from "@/lib/marketing-queue";
import { marketingSettingsKey, parseMarketingSettings } from "@/lib/marketing-settings";
import { createMarketingUnsubscribeToken } from "@/lib/marketing-unsubscribe";
import { MarketingDeliveryError, sendMarketingEmail } from "@/lib/marketing-resend";
import { pushToUser } from "@/lib/push";
import { productImageUrl } from "@/lib/media-urls";
import { createTranslator, type Translate } from "@/lib/i18n/translate";
import { emailFont, emailLang, emailTranslator } from "@/lib/i18n/email";

type Sender = typeof sendMarketingEmail;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[c]!);

export async function scheduleCartReminders(client: PrismaClient = prisma, now = new Date()) {
  const stored = await client.siteSetting.findUnique({ where: { key: marketingSettingsKey }, select: { value: true } });
  const settings = parseMarketingSettings(stored?.value ?? null);
  if (!settings.enabled || !settings.abandonedCart.enabled) return 0;
  const rows = await client.$queryRaw<Array<{ id: string; userId: string; createdAt: Date; reminder: number }>>`
    SELECT r."id", r."userId", r."createdAt", n.reminder
    FROM "MarketingCartRevision" r
    JOIN "MarketingCartState" s ON s."revisionId" = r."id" AND s."userId" = r."userId"
    JOIN "User" u ON u."id" = r."userId"
    CROSS JOIN (VALUES (1), (2), (3)) AS n(reminder)
    WHERE r."closedAt" IS NULL AND r."recoveredAt" IS NULL
      AND u."role" = 'CUSTOMER' AND u."isActive" = true AND u."marketingEmailsEnabled" = true
      AND u."email" IS NOT NULL AND u."emailVerified" IS NOT NULL
      AND r."createdAt" <= ${now} - (CASE n.reminder WHEN 1 THEN ${settings.abandonedCart.firstHours} WHEN 2 THEN ${settings.abandonedCart.secondHours} ELSE ${settings.abandonedCart.thirdHours} END * INTERVAL '1 hour')
      AND NOT EXISTS (SELECT 1 FROM "MarketingQueueItem" q WHERE q."deduplicationKey" = 'cart:' || r."id" || ':' || n.reminder::text)
    ORDER BY r."createdAt", n.reminder LIMIT 100
  `;
  if (!rows.length) return 0;
  const result = await client.marketingQueueItem.createMany({
    data: rows.map((row) => ({
      userId: row.userId, campaign: "ABANDONED_CART", cartRevisionId: row.id, reminderNumber: row.reminder,
      deduplicationKey: `cart:${row.id}:${row.reminder}`,
      scheduledAt: cartReminderDueTimes(row.createdAt, settings.abandonedCart.firstHours, settings.abandonedCart.secondHours, settings.abandonedCart.thirdHours)[row.reminder - 1]
    })),
    skipDuplicates: true
  });
  return result.count;
}

async function isCurrentCart(transaction: Prisma.TransactionClient, userId: string, revisionId: string | null) {
  if (!revisionId) return false;
  const state = await transaction.marketingCartState.findUnique({ where: { userId }, include: { revision: true } });
  if (!state?.revision || state.revision.id !== revisionId || state.revision.closedAt || state.revision.recoveredAt) return false;
  const items = await transaction.cartItem.findMany({ where: { userId }, select: { productId: true, quantity: true, variantKey: true } });
  return items.length > 0 && cartFingerprint(items.map((item) => ({ ...item, variant: item.variantKey }))) === state.revision.fingerprint;
}

function messageBody(base: URL, userId: string, email: string, lines: Array<{ name: string; price: number; quantity: number; image: string }>, reminderNumber: number, t: Translate = createTranslator("en")) {
  const cartUrl = new URL("/cart", base);
  cartUrl.searchParams.set("utm_source", "email");
  cartUrl.searchParams.set("utm_campaign", `cart-reminder-${reminderNumber}`);
  const checkoutUrl = new URL("/checkout", base);
  checkoutUrl.searchParams.set("utm_source", "email");
  checkoutUrl.searchParams.set("utm_campaign", `cart-reminder-${reminderNumber}`);
  const preferences = new URL("/account/marketing-preferences", base).toString();
  const unsubscribe = new URL("/unsubscribe", base);
  unsubscribe.searchParams.set("token", createMarketingUnsubscribeToken(userId, email));
  const textLines = lines.map((item) => `${item.name} × ${t.num(item.quantity)} — ${t.money(Number(item.price))}`);
  const htmlLines = lines.map((item) => {
    let image = "";
    try {
      const url = new URL(item.image, base);
      if (url.protocol === "https:" || url.origin === base.origin) image = `<img src="${escapeHtml(url.toString())}" alt="" width="80" height="80" style="border-radius:8px;object-fit:cover;display:block" />`;
    } catch {
      console.error("Invalid product image URL in marketing cart reminder.");
    }
    return `<tr><td style="padding:8px 12px 8px 0;width:80px">${image}</td><td style="padding:8px 0;font-family:${emailFont(t)};font-size:14px"><strong>${escapeHtml(item.name)}</strong><br/>${t("Qty")} ${t.num(item.quantity)} · ${t.money(Number(item.price))}</td></tr>`;
  });
  const headline = t(reminderNumber === 1 ? "Items in your cart are waiting for you." : reminderNumber === 2 ? "Still thinking it over? Your cart is saved." : "Last reminder: your cart is still waiting.");
  return {
    subject: t(reminderNumber === 3 ? "Last reminder: items in your cart are waiting" : "Items in your cart are waiting for you"),
    unsubscribeUrl: (() => { const oneClick = new URL("/api/marketing/unsubscribe", base); oneClick.search = unsubscribe.search; return oneClick.toString(); })(),
    text: `${headline}\n\n${textLines.join("\n")}\n\n${t("Checkout")}: ${checkoutUrl}\n${t("View cart")}: ${cartUrl}\n\n${t("Manage preferences")}: ${preferences}\n${t("Unsubscribe")}: ${unsubscribe}`,
    html: `<div lang="${emailLang(t)}" style="font-family:${emailFont(t)};max-width:560px"><p style="font-size:18px"><strong>${escapeHtml(headline)}</strong></p><table role="presentation" style="border-collapse:collapse">${htmlLines.join("")}</table><p style="margin:20px 0"><a href="${escapeHtml(checkoutUrl.toString())}" style="background:#0f6b46;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold;display:inline-block">${t("Checkout")}</a> &nbsp; <a href="${escapeHtml(cartUrl.toString())}">${t("View cart")}</a></p><p style="font-size:12px;color:#666"><a href="${escapeHtml(preferences)}">${t("Manage preferences")}</a> · <a href="${escapeHtml(unsubscribe.toString())}">${t("Unsubscribe")}</a></p></div>`
  };
}

export async function processCartReminder(id: string, client: PrismaClient = prisma, send: Sender = sendMarketingEmail) {
  const reservation = await reserveMarketingItem(id, async (transaction, item) => {
    const queue = await transaction.marketingQueueItem.findUnique({ where: { id: item.id } });
    return queue?.campaign === "ABANDONED_CART" && await isCurrentCart(transaction, item.userId, queue.cartRevisionId);
  }, client);
  if (reservation.status !== "RESERVED") {
    if (reservation.status === "INELIGIBLE") {
      await client.marketingQueueItem.updateMany({ where: { id, status: "QUEUED" }, data: { status: "CANCELLED", finishedAt: new Date() } });
    } else if (reservation.status === "FREQUENCY_LIMIT") {
      await client.marketingQueueItem.updateMany({ where: { id, status: "QUEUED" }, data: { scheduledAt: new Date(Date.now() + 60 * 60 * 1000) } });
    }
    return reservation.status;
  }
  const queue = await client.marketingQueueItem.findUniqueOrThrow({ where: { id } });
  const messageId = queue.id;
  try {
    const message = await client.marketingEmail.upsert({
      where: { id: messageId },
      create: { id: messageId, userId: queue.userId, campaign: queue.campaign, deduplicationKey: queue.deduplicationKey, recipientEmail: reservation.email },
      update: {}
    });
    if (message.recipientEmail !== reservation.email || message.deduplicationKey !== queue.deduplicationKey) {
      throw new Error("Marketing queue message identity changed.");
    }
    return await client.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${queue.userId} FOR UPDATE`;
      await transaction.$queryRaw`SELECT "key" FROM "SiteSetting" WHERE "key" = ${marketingSettingsKey} FOR SHARE`;
      const user = await transaction.user.findUnique({ where: { id: queue.userId }, select: { role: true, isActive: true, email: true, emailVerified: true, marketingEmailsEnabled: true } });
      const setting = await transaction.siteSetting.findUnique({ where: { key: marketingSettingsKey }, select: { value: true } });
      const settings = parseMarketingSettings(setting?.value ?? null);
      if (!user || user.role !== "CUSTOMER" || !user.isActive || !user.emailVerified || !user.marketingEmailsEnabled ||
          user.email !== reservation.email || !settings.enabled || !settings.abandonedCart.enabled ||
          !await isCurrentCart(transaction, queue.userId, queue.cartRevisionId)) {
        await transaction.marketingQueueItem.update({ where: { id }, data: { status: "CANCELLED", finishedAt: new Date() } });
        return "CANCELLED";
      }
      if (!queue.cartRevisionId || !queue.reminderNumber || queue.reminderNumber < 1 || queue.reminderNumber > 3) {
        throw new Error("Cart reminder is missing its revision or reminder number.");
      }
      const revision = await transaction.marketingCartRevision.findUniqueOrThrow({ where: { id: queue.cartRevisionId } });
      const due = cartReminderDueTimes(revision.createdAt, settings.abandonedCart.firstHours, settings.abandonedCart.secondHours, settings.abandonedCart.thirdHours)[queue.reminderNumber - 1];
      if (due > new Date()) {
        await transaction.marketingQueueItem.update({ where: { id }, data: { status: "QUEUED", reservedAt: null, scheduledAt: due } });
        return "NOT_DUE";
      }
      const cart = await transaction.cartItem.findMany({
        where: { userId: queue.userId },
        include: {
          product: { select: { id: true, name: true, price: true, image: true, isActive: true, isApproved: true, status: true, stock: true } },
          productVariant: { select: { stock: true } }
        }
      });
      if (cart.some(({ product, productVariant, quantity }) => !product.isActive || !product.isApproved ||
          product.status !== "ACTIVE" || product.stock < quantity || (productVariant && productVariant.stock < quantity))) {
        await transaction.marketingQueueItem.update({ where: { id }, data: { status: "CANCELLED", finishedAt: new Date() } });
        return "CANCELLED";
      }
      const base = new URL(process.env.NEXTAUTH_URL ?? "");
      if (!["https:", "http:"].includes(base.protocol)) throw new Error("Invalid NEXTAUTH_URL.");
      const body = messageBody(base, queue.userId, reservation.email, cart.map(({ product, quantity }) => ({
        name: product.name, price: Number(product.price), quantity, image: productImageUrl(product.id, product.image)
      })), queue.reminderNumber, await emailTranslator(reservation.email));
      const providerEmailId = await send({ ...body, to: reservation.email, idempotencyKey: queue.deduplicationKey, marketingEmailId: messageId });
      await transaction.marketingEmail.update({ where: { id: messageId }, data: { providerEmailId, acceptedAt: new Date() } });
      await transaction.marketingQueueItem.update({ where: { id }, data: { status: "ACCEPTED", finishedAt: new Date() } });
      // Browser notification too, if this customer allowed notifications.
      void pushToUser(queue.userId, { title: "You left items in your cart", body: `${cart.length} item${cart.length === 1 ? "" : "s"} waiting — complete your order.`, url: "/cart?utm_source=push&utm_campaign=cart-reminder", tag: "cart-reminder" }).catch(() => undefined);
      return "ACCEPTED";
    }, { timeout: 30000 });
  } catch (error) {
    console.error("Marketing cart reminder could not be completed.", error);
    if (error instanceof MarketingDeliveryError && error.outcome === "rejected" && error.status === 429) {
      await client.marketingQueueItem.updateMany({
        where: { id, status: "RESERVED" },
        data: { status: "QUEUED", reservedAt: null, scheduledAt: new Date(Date.now() + 60 * 60 * 1000), lastError: "Resend rate limited the request." }
      });
      return "RETRY";
    }
    await client.marketingQueueItem.updateMany({
      where: { id, status: "RESERVED" },
      data: { status: "UNKNOWN", finishedAt: new Date(), lastError: error instanceof MarketingDeliveryError ? `${error.outcome}${error.status ? ` (${error.status})` : ""}` : "Processing outcome unknown" }
    });
    return "UNKNOWN";
  }
}

export async function processMarketingCartQueue(client: PrismaClient = prisma) {
  const interrupted = await client.marketingQueueItem.updateMany({
    where: { campaign: "ABANDONED_CART", status: "RESERVED", reservedAt: { lt: new Date(Date.now() - 5 * 60 * 1000) } },
    data: { status: "UNKNOWN", finishedAt: new Date(), lastError: "Processing interrupted; delivery outcome requires reconciliation." }
  });
  if (interrupted.count) console.error("Marketing reminders require reconciliation.", { count: interrupted.count });
  const scheduled = await scheduleCartReminders(client);
  const stored = await client.siteSetting.findUnique({ where: { key: marketingSettingsKey }, select: { value: true } });
  const settings = parseMarketingSettings(stored?.value ?? null);
  if (!settings.enabled || !settings.abandonedCart.enabled) return { scheduled, results: {} };
  const due = await client.marketingQueueItem.findMany({
    where: { campaign: "ABANDONED_CART", status: "QUEUED", scheduledAt: { lte: new Date() } },
    select: { id: true }, orderBy: [{ scheduledAt: "asc" }, { id: "asc" }], take: 100
  });
  const results: Record<string, number> = {};
  for (const item of due) {
    const result = await processCartReminder(item.id, client);
    results[result] = (results[result] ?? 0) + 1;
  }
  return { scheduled, results };
}
