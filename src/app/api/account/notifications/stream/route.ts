import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { subscribeToNotifications } from "@/lib/notification-hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return new Response("Sign in to receive notifications.", { status: 401 });

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          close();
        }
      };
      const push = async () => {
        try {
          const [unreadCount, user] = await Promise.all([
            prisma.notification.count({ where: { userId, isRead: false } }),
            prisma.user.findUnique({ where: { id: userId }, select: { notificationSoundEnabled: true } })
          ]);
          send("notification", { unreadCount, soundEnabled: user?.notificationSoundEnabled ?? true });
        } catch (error) {
          console.error("Could not read notification state for the live stream.", error);
        }
      };
      const unsubscribe = subscribeToNotifications(userId, () => void push());
      // Keep-alive comment so proxies do not close the idle connection; it carries no data and the client does not poll.
      const keepAlive = setInterval(() => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(": keep-alive\n\n")); } catch { close(); }
      }, 20000);
      function close() {
        if (closed) return;
        closed = true;
        clearInterval(keepAlive);
        unsubscribe();
        try { controller.close(); } catch { /* already closed */ }
      }
      cleanup = close;
      request.signal.addEventListener("abort", close);
      controller.enqueue(encoder.encode("retry: 3000\n\n"));
      void push();
    },
    cancel() {
      cleanup();
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    }
  });
}
