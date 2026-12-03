/**
 * Browser push notifications (Web Push, VAPID). Works on desktop Chrome / Edge / Firefox / Safari,
 * Android, and iPhone / iPad (iOS 16.4+) when the site is added to the Home Screen.
 *
 * Environment (optional; push is simply off without it):
 *   NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:you@domain or https URL)
 * Generate keys once: npx web-push generate-vapid-keys
 */
import { after } from "next/server";
import webpush from "web-push";
import { prisma } from "@/lib/prisma";

export type PushMessage = { title: string; body: string; url?: string; tag?: string; image?: string };

export function vapidPublicKey() {
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;
}

export function isPushConfigured() {
  return Boolean(vapidPublicKey() && process.env.VAPID_PRIVATE_KEY?.trim());
}

let configured = false;
function configure() {
  if (configured) return true;
  const publicKey = vapidPublicKey();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT?.trim() || process.env.NEXTAUTH_URL || "mailto:support@gramerbazaar.com", publicKey, privateKey);
  configured = true;
  return true;
}

type Subscription = { id: string; endpoint: string; p256dh: string; auth: string };

async function deliver(subscription: Subscription, message: PushMessage) {
  try {
    await webpush.sendNotification(
      { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
      JSON.stringify({ title: message.title.slice(0, 120), body: message.body.slice(0, 300), url: message.url ?? "/", tag: message.tag, image: message.image }),
      { TTL: 24 * 60 * 60, urgency: "normal" }
    );
    await prisma.pushSubscription.update({ where: { id: subscription.id }, data: { lastSentAt: new Date(), failureCount: 0 } }).catch(() => undefined);
    return true;
  } catch (error) {
    const status = typeof error === "object" && error !== null && "statusCode" in error ? Number(error.statusCode) : 0;
    if (status === 404 || status === 410) {
      // Unsubscribed in the browser: forget it.
      await prisma.pushSubscription.delete({ where: { id: subscription.id } }).catch(() => undefined);
    } else {
      await prisma.pushSubscription.update({ where: { id: subscription.id }, data: { failureCount: { increment: 1 } } }).catch(() => undefined);
    }
    return false;
  }
}

/** Send to every browser where this user allowed notifications. Returns how many accepted. */
export async function pushToUser(userId: string, message: PushMessage) {
  if (!configure()) return 0;
  const subscriptions = await prisma.pushSubscription.findMany({ where: { userId, failureCount: { lt: 5 } }, select: { id: true, endpoint: true, p256dh: true, auth: true } });
  let sent = 0;
  for (const subscription of subscriptions) if (await deliver(subscription, message)) sent++;
  return sent;
}

/** Broadcast to subscriptions (optionally only signed-in users in userIds), in pages. */
export async function pushToSubscribers(message: PushMessage, options: { userIds?: string[]; afterId?: string | null; limit?: number } = {}) {
  if (!configure()) return { sent: 0, lastId: null as string | null, done: true };
  const limit = options.limit ?? 200;
  const subscriptions = await prisma.pushSubscription.findMany({
    where: { failureCount: { lt: 5 }, ...(options.userIds ? { userId: { in: options.userIds } } : {}), ...(options.afterId ? { id: { gt: options.afterId } } : {}) },
    orderBy: { id: "asc" },
    take: limit,
    select: { id: true, endpoint: true, p256dh: true, auth: true }
  });
  let sent = 0;
  for (const subscription of subscriptions) if (await deliver(subscription, message)) sent++;
  return { sent, lastId: subscriptions.at(-1)?.id ?? null, done: subscriptions.length < limit };
}

/** Schedule a push after the response (inside a request) or right away (cron / scripts). */
export function schedulePushToUser(userId: string, message: PushMessage) {
  const run = () => pushToUser(userId, message).catch((error: unknown) => console.error("Push notification failed.", error));
  try {
    after(run);
  } catch {
    void run();
  }
}
