import { NotificationsList } from "@/components/NotificationsList";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { VendorNotificationEmails } from "@/components/VendorNotificationEmails";
import { PushOptIn } from "@/components/PushOptIn";
import { getT } from "@/lib/i18n/server";

export default async function AccountNotificationsPage() {
  const t = await getT();
  const session = await auth();
  if (!session?.user?.id) redirect("/login?callbackUrl=/account/notifications");
  if (session.user.role === "VENDOR") redirect("/vendor/notifications");
  const account = await prisma.user.findUnique({ where: { id: session.user.id }, select: { email: true, secondaryNotificationEmail: true, secondaryNotificationEmailVerifiedAt: true } });
  const notifications = await prisma.notification.findMany({
    where: { userId: session.user.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, orderId: true, href: true, title: true, message: true, type: true, createdAt: true, isRead: true }
  });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Your corner of the Bazaar")}</span>
    <h1>{t("Notifications")}</h1>
    <VendorNotificationEmails endpoint="/api/account/notification-emails" primaryEmail={account?.email ?? ""} secondaryEmail={account?.secondaryNotificationEmailVerifiedAt ? account.secondaryNotificationEmail : null}
      description={t("Order, shipping, delivery, refund, return and security emails go to both addresses (maximum 2). The secondary address only receives notifications; it cannot sign in.")} />
    <PushOptIn variant="settings" />
    <NotificationsList notifications={notifications.map((notification) => ({ ...notification, createdAt: notification.createdAt.toISOString() }))} />
  </main>;
}
