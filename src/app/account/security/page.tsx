import Link from "next/link";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SecuritySettings } from "@/components/SecuritySettings";
import { PortalNavigation } from "@/components/PortalNavigation";
import { PAYOUT_DEVICE_COOKIE } from "@/lib/payout-access";
import { isAdminRole } from "@/lib/admin-roles";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/** Settings → Security: Face ID / fingerprint, remembered devices, payout trusted devices. */
export default async function SecurityPage() {
  const t = await getT();
  const session = await auth();
  if (!session?.user?.id || session.user.role === "DISABLED") redirect("/login?callbackUrl=/account/security");
  const userId = session.user.id;
  const now = new Date();
  const [passkeys, sessions, devices] = await Promise.all([
    prisma.webAuthnCredential.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, select: { id: true, label: true, createdAt: true, lastUsedAt: true } }),
    prisma.userSession.findMany({ where: { userId, revokedAt: null, expiresAt: { gt: now } }, orderBy: { lastSeenAt: "desc" }, take: 50 }),
    prisma.trustedDevice.findMany({ where: { userId, purpose: "PAYOUT_ACCESS", revokedAt: null, expiresAt: { gt: now } }, orderBy: { createdAt: "desc" }, take: 50 })
  ]);
  const deviceToken = (await cookies()).get(PAYOUT_DEVICE_COOKIE)?.value;
  const deviceHash = deviceToken ? createHash("sha256").update(deviceToken).digest("hex") : null;
  const isVendor = session.user.role === "VENDOR";
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Settings")}</span>
    <h1>{t("Security")}</h1>
    {isVendor ? <PortalNavigation type="vendor" /> : <p><Link href={isAdminRole(session.user.role) ? "/admin" : session.user.role === "AFFILIATE" ? "/affiliate" : "/account"}>{t("← Back to your account")}</Link></p>}
    <SecuritySettings
      showTrustedDevices={isVendor || devices.length > 0}
      passkeys={passkeys.map((row) => ({ id: row.id, label: row.label ?? "Device", createdAt: row.createdAt.toISOString(), lastUsedAt: row.lastUsedAt?.toISOString() ?? null }))}
      sessions={sessions.map((row) => ({ id: row.id, label: row.label ?? "Device", method: row.method, rememberMe: row.rememberMe, lastSeenAt: row.lastSeenAt.toISOString(), expiresAt: row.expiresAt.toISOString(), current: row.id === session.sessionId }))}
      trustedDevices={devices.map((row) => ({ id: row.id, label: row.label ?? "Device", createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(), current: row.tokenHash === deviceHash }))}
    />
  </main>;
}
