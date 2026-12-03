"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { NotificationSoundToggle } from "@/components/NotificationSoundToggle";
import { useI18n } from "@/components/I18nProvider";

type NotificationItem = { id: string; orderId: string | null; href?: string | null; title: string; message: string; type: string; createdAt: string; isRead: boolean };

export function NotificationsList({ notifications, audience = "customer" }: { notifications: NotificationItem[]; audience?: "vendor" | "customer" }) {
  const { t } = useI18n();
  const linkFor = (notification: NotificationItem) => notification.href ?? (notification.orderId ? (audience === "vendor" ? `/vendor/orders/${notification.orderId}` : `/orders/${notification.orderId}`) : null);
  const pathname = usePathname();
  const router = useRouter();
  const [freshIds, setFreshIds] = useState<string[]>([]);
  const [items, setItems] = useState(notifications);
  const [error, setError] = useState("");
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("gramerbazaar-notification-arrived", refresh);
    return () => window.removeEventListener("gramerbazaar-notification-arrived", refresh);
  }, [router]);

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      setItems((current) => {
        const known = new Set(current.map((item) => item.id));
        const added = notifications.filter((item) => !known.has(item.id));
        if (!added.length) return current;
        setFreshIds(added.map((item) => item.id));
        return [...added, ...current];
      });
    }, 0);
    return () => window.clearTimeout(timerId);
  }, [notifications]);

  useEffect(() => {
    if (!freshIds.length) return;
    const timerId = window.setTimeout(() => setFreshIds([]), 6000);
    return () => window.clearTimeout(timerId);
  }, [freshIds]);
  const [busy, setBusy] = useState(false);
  const unread = items.some((notification) => !notification.isRead);

  async function markRead(ids: string[]) {
    if (!ids.length) return;
    setBusy(true);
    setError("");
    setItems((current) => current.map((notification) => ids.includes(notification.id) ? { ...notification, isRead: true } : notification));
    try {
      const response = await fetch("/api/account/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids })
      });
      const body: unknown = await response.json();
      if (!response.ok || typeof body !== "object" || body === null || !("unreadCount" in body) || typeof body.unreadCount !== "number") {
        throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Update failed.");
      }
      window.dispatchEvent(new CustomEvent("gramerbazaar-notifications-change", { detail: { unreadCount: body.unreadCount } }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Update failed.");
      setItems(notifications);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    // New-order alerts stay unread (green) until the vendor opens the order; everything else is marked on view.
    const unreadIds = notifications.filter((notification) => !notification.isRead && !(notification.type === "NEW_ORDER" && notification.orderId)).map((notification) => notification.id);
    if (unreadIds.length) {
      const timerId = window.setTimeout(() => void markRead(unreadIds), 0);
      return () => window.clearTimeout(timerId);
    }
    window.dispatchEvent(new Event("gramerbazaar-notifications-change"));
    // Mark only the notifications rendered on this page as viewed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  return <>
    <NotificationSoundToggle />
    {unread && <button className="button-outline" style={{ margin: "14px 0" }} onClick={() => void markRead(items.filter((notification) => !notification.isRead).map((notification) => notification.id))} disabled={busy}>{busy ? t("Updating…") : t("Mark all as read")}</button>}
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {!items.length ? <div className="empty-state">{t("You’re all caught up.")}</div> : <div className="notification-list">{items.map((notification) => <article className={`portal-card notification-card ${!notification.isRead && notification.type === "NEW_ORDER" ? "notification-new-order" : ""} ${freshIds.includes(notification.id) ? "notification-flash" : ""} ${notification.isRead ? "notification-read" : "notification-unread"}`} key={notification.id}>
      <div className="notification-card-main">
        {linkFor(notification) ? <Link className="notification-card-link" href={linkFor(notification)!} onClick={() => void markRead([notification.id])}>
          <strong>{notification.title}</strong><p>{notification.message}</p><small>{t.status(notification.type, notification.type.replaceAll("_", " "))} · {t.date((new Date(notification.createdAt)), { dateStyle: "short", timeStyle: "medium" })}</small>
        </Link> : <div><strong>{notification.title}</strong><p>{notification.message}</p><small>{t.status(notification.type, notification.type.replaceAll("_", " "))} · {t.date((new Date(notification.createdAt)), { dateStyle: "short", timeStyle: "medium" })}</small></div>}
      </div>
      {notification.type === "NEW_ORDER" && notification.orderId && <div className="notification-card-actions">
        <Link className="button-outline" href={`/vendor/orders/${notification.orderId}`} onClick={() => void markRead([notification.id])}>{t("View Order")}</Link>
        <Link className="button-primary" href={`/vendor/orders/${notification.orderId}/label`} onClick={() => void markRead([notification.id])}>{t("Print Label")}</Link>
      </div>}
    </article>)}</div>}
  </>;
}
