"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { playNotificationSound, prepareNotificationSound } from "@/lib/notification-sound";
import { useI18n } from "@/components/I18nProvider";

export function NotificationBell() {
  const { t } = useI18n();
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [unreadCount, setUnreadCount] = useState(0);
  const [error, setError] = useState("");
  const previousCount = useRef<number | null>(null);
  const soundEnabled = useRef(true);
  const notificationsHref = session?.user?.role === "VENDOR" ? "/vendor/notifications" : "/account/notifications";

  useEffect(() => {
    previousCount.current = null;
    if (!userId) {
      const resetId = window.setTimeout(() => setUnreadCount(0), 0);
      return () => window.clearTimeout(resetId);
    }
    prepareNotificationSound();
    // One server-sent-events connection pushes every change; EventSource reconnects on its own.
    const source = new EventSource("/api/account/notifications/stream");
    source.addEventListener("open", () => setError(""));
    source.addEventListener("error", () => setError(t("Live notifications are reconnecting.")));
    source.addEventListener("notification", (event) => {
      try {
        const data: unknown = JSON.parse((event as MessageEvent<string>).data);
        if (typeof data !== "object" || data === null || !("unreadCount" in data) || typeof data.unreadCount !== "number") return;
        const count = data.unreadCount;
        if ("soundEnabled" in data && typeof data.soundEnabled === "boolean") soundEnabled.current = data.soundEnabled;
        // Sound only when the unread count rises; the first snapshot and reads stay silent.
        if (previousCount.current !== null && count > previousCount.current) {
          if (soundEnabled.current) playNotificationSound();
          window.dispatchEvent(new Event("gramerbazaar-notification-arrived"));
        }
        previousCount.current = count;
        setUnreadCount(count);
      } catch (caught) {
        console.error("Could not read a live notification update.", caught);
      }
    });
    const handleNotificationChange = (event: Event) => {
      const count = (event as CustomEvent<{ unreadCount?: unknown }>).detail?.unreadCount;
      if (typeof count === "number") {
        previousCount.current = count;
        setUnreadCount(count);
      }
    };
    const handleSoundChange = (event: Event) => {
      const enabled = (event as CustomEvent<{ soundEnabled?: unknown }>).detail?.soundEnabled;
      if (typeof enabled === "boolean") soundEnabled.current = enabled;
    };
    window.addEventListener("gramerbazaar-notifications-change", handleNotificationChange);
    window.addEventListener("gramerbazaar-sound-change", handleSoundChange);
    return () => {
      source.close();
      window.removeEventListener("gramerbazaar-notifications-change", handleNotificationChange);
      window.removeEventListener("gramerbazaar-sound-change", handleSoundChange);
    };
  }, [userId, t]);
  return <span className="notification-bell-wrap">
    <Link
      className="header-action notification-bell"
      href={notificationsHref}
      aria-label={`Notifications, ${unreadCount} unread`}
      title={error || t("Notifications")}
    >
      <Bell size={18} aria-hidden="true" />
      {unreadCount > 0 && <span className="notification-count" aria-label={`${unreadCount} unread notifications`}>{unreadCount > 99 ? "99+" : unreadCount}</span>}
    </Link>
    {error && <span className="visually-hidden" role="status">{t(error)}</span>}
  </span>;
}
