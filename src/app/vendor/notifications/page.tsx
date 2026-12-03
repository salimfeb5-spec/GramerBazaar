import { NotificationsList } from "@/components/NotificationsList";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { VendorNotificationEmails } from "@/components/VendorNotificationEmails";
import { PushOptIn } from "@/components/PushOptIn";
import { getT } from "@/lib/i18n/server";

export default async function VendorNotificationsPage() {
  const t = await getT();
  const { session, vendor } = await requireVendor();
  const notifications = await prisma.notification.findMany({
    where: { userId: session.user.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, orderId: true, href: true, title: true, message: true, type: true, createdAt: true, isRead: true }
  });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller studio")}</span>
    <h1>{t("Notifications")}</h1>
    <PortalNavigation type="vendor" />
    <VendorNotificationEmails primaryEmail={session.user.email ?? ""} secondaryEmail={vendor.secondaryNotificationEmailVerifiedAt ? vendor.secondaryNotificationEmail : null} />
    <PushOptIn variant="settings" />
    <NotificationsList audience="vendor" notifications={notifications.map((notification) => ({ ...notification, createdAt: notification.createdAt.toISOString() }))} />
  </main>;
}
