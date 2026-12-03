import Link from "next/link";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NotificationsList } from "@/components/NotificationsList";
import { redirect } from "next/navigation";
import { VipBadge } from "@/components/VipBadge";
import { isAdminRole } from "@/lib/admin-roles";
import { getT } from "@/lib/i18n/server";

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ verified?: string }> }) {
  const t = await getT();
  const session = await auth();
  if (!session?.user?.id) return <main className="subpage"><div className="empty-state">{t("Sign in to manage your account.")}<p><Link className="button-primary" href="/login">{t("Sign in")}</Link></p></div></main>;
  if (session.user.role === "VENDOR") redirect("/vendor");
  if (isAdminRole(session.user.role)) redirect("/admin");
  if (session.user.role === "AFFILIATE") redirect("/affiliate");
  const [{ verified }, account, notifications] = await Promise.all([searchParams, prisma.user.findUnique({
    where: { id: session.user.id },
    select: { emailVerified: true, vipGrantedAt: true }
  }), prisma.notification.findMany({
    where: { userId: session.user.id },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, orderId: true, title: true, message: true, type: true, createdAt: true, isRead: true }
  })]);
  if (!account) throw new Error("Customer account was not found.");
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Your corner of the Bazaar")}</span>
    <h1>{t("Hello,")}{" "}{session.user.name ?? t("there")}.</h1>
    {account.vipGrantedAt && <p><VipBadge /></p>}
    <p className="subpage-lead">{session.user.email}</p>
    {verified === "1" && account.emailVerified && <p role="status" className="notice">{t("Email verified successfully. Welcome to GramerBazaar.")}</p>}
    {!account.emailVerified && <p className="notice">{t("Your email is not verified.")}{" "}<Link href="/verify-email">{t("Request a verification email")}</Link>{" "}{t("when email delivery is available.")}</p>}
    <div className="portal-grid">
      <Link className="portal-card" href="/orders"><h2>{t("Orders & tracking")}</h2><p>{t("Check what you ordered and where it is.")}</p></Link>
      <Link className="portal-card" href="/account/profile"><h2>{t("Profile settings")}</h2><p>{t("Manage your personal information, address, and password.")}</p></Link>
      <Link className="portal-card" href="/account/marketing-preferences"><h2>{t("Marketing preferences")}</h2><p>{t("Choose whether to receive marketing emails.")}</p></Link>
      <Link className="portal-card" href="/account/notifications"><h2>{t("Notifications")}</h2><p>{t("View order updates and account messages.")}</p></Link>
      <Link className="portal-card" href="/account/returns"><h2>{t("Return Center")}</h2><p>{t("Manage return and replacement requests, evidence, and refunds.")}</p></Link>
      <Link className="portal-card" href="/account/wishlist"><h2>{t("Wishlist")}</h2><p>{t("Keep your favorite finds close by.")}</p></Link>
      <Link className="portal-card" href="/account/addresses"><h2>{t("Delivery addresses")}</h2><p>{t("Manage the addresses used at checkout.")}</p></Link>
      <Link className="portal-card" href="/account/security"><h2>{t("Security")}</h2><p>{t("Face ID / fingerprint login and signed-in devices.")}</p></Link>
      <Link className="portal-card" href="/vendor"><h2>{t("Sell with us")}</h2><p>{t("Bring your shop and products to the Bazaar.")}</p></Link>
      <Link className="portal-card" href="/search"><h2>{t("Find something lovely")}</h2><p>{t("Discover new local favorites and makers.")}</p></Link>
    </div>
    <h2 style={{ marginTop: 32 }}>{t("Notifications")}</h2>
    <NotificationsList notifications={notifications.map((notification) => ({
      ...notification,
      createdAt: notification.createdAt.toISOString()
    }))} />
  </main>;
}
