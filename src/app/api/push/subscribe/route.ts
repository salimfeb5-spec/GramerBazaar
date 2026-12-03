import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { isVisitorId } from "@/lib/analytics";

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(1000).refine((value) => value.startsWith("https://")),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) })
});
const postSchema = z.object({ subscription: subscriptionSchema, visitorId: z.string().optional() });
const deleteSchema = z.object({ endpoint: z.string().url().max(1000) });

/** Save this browser's push subscription (after the user allowed notifications). */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "push-subscribe", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid subscription." }, { status: 400 });
  const session = await auth();
  const userId = session?.user?.id && session.user.role !== "DISABLED" ? session.user.id : null;
  const { endpoint, keys } = parsed.data.subscription;
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { endpoint, p256dh: keys.p256dh, auth: keys.auth, userId, visitorId: isVisitorId(parsed.data.visitorId) ? parsed.data.visitorId : null, userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? null },
    update: { p256dh: keys.p256dh, auth: keys.auth, failureCount: 0, ...(userId ? { userId } : {}) }
  });
  return NextResponse.json({ subscribed: true });
}

/** Turn notifications off for this browser. */
export async function DELETE(request: Request) {
  const blocked = await protectMutation(request, { key: "push-subscribe", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = deleteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  await prisma.pushSubscription.deleteMany({ where: { endpoint: parsed.data.endpoint } });
  return NextResponse.json({ unsubscribed: true });
}
