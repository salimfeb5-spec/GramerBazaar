import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { protectMutation } from "@/lib/api-security";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to view notifications." }, { status: 401 });
  try {
    const [unreadCount, user] = await Promise.all([
      prisma.notification.count({ where: { userId: session.user.id, isRead: false } }),
      prisma.user.findUnique({ where: { id: session.user.id }, select: { notificationSoundEnabled: true } })
    ]);
    return NextResponse.json({ unreadCount, soundEnabled: user?.notificationSoundEnabled ?? true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Could not load notification count.", error);
    return NextResponse.json({ error: "We could not load your notifications." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "notifications", limit: 120, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to update notifications." }, { status: 401 });
  const body: unknown = await request.json().catch(() => ({}));
  if (typeof body === "object" && body !== null && "soundEnabled" in body) {
    if (typeof body.soundEnabled !== "boolean") return NextResponse.json({ error: "Sound setting is invalid." }, { status: 400 });
    try {
      await prisma.user.update({ where: { id: session.user.id }, data: { notificationSoundEnabled: body.soundEnabled } });
      return NextResponse.json({ soundEnabled: body.soundEnabled });
    } catch (error) {
      console.error("Could not save the notification sound setting.", error);
      return NextResponse.json({ error: "We could not save your sound setting." }, { status: 500 });
    }
  }
  const ids = typeof body === "object" && body !== null && "ids" in body ? body.ids : undefined;
  const orderId = typeof body === "object" && body !== null && "orderId" in body && typeof body.orderId === "string" && body.orderId.length <= 100 ? body.orderId : undefined;
  if (ids !== undefined && (!Array.isArray(ids) || ids.length > 100 || !ids.every((id): id is string => typeof id === "string" && id.length <= 100))) {
    return NextResponse.json({ error: "Notification identifiers are invalid." }, { status: 400 });
  }
  try {
    const result = await prisma.notification.updateMany({
      where: { userId: session.user.id, isRead: false, ...(ids ? { id: { in: ids } } : {}), ...(orderId ? { orderId } : {}) },
      data: { isRead: true }
    });
    const unreadCount = await prisma.notification.count({ where: { userId: session.user.id, isRead: false } });
    return NextResponse.json({ updated: result.count, unreadCount });
  } catch (error) {
    console.error("Could not mark notifications as read.", error);
    return NextResponse.json({ error: "We could not update your notifications." }, { status: 500 });
  }
}
