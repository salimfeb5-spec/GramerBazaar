import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const groups: Record<string, string[]> = {
  login: ["LOGIN_SUCCESS", "LOGIN_FAILED", "LOGIN_PASSKEY", "LOGIN_PASSKEY_FAILED", "LOGOUT", "SESSION_REVOKED", "SESSION_EXPIRED"],
  otp: ["OTP_SENT", "OTP_VERIFIED", "OTP_FAILED", "OTP_LOCKED"],
  payout: ["PAYOUT_ACCESS_GRANTED", "PAYOUT_ACCESS_REQUIRED", "TRUSTED_DEVICE_ADDED", "TRUSTED_DEVICE_REVOKED"],
  biometric: ["BIOMETRIC_ENROLLED", "BIOMETRIC_REMOVED", "BIOMETRIC_ENROLL_FAILED"],
  email: ["EMAIL_CHANGED", "PASSWORD_CHANGED", "SECONDARY_EMAIL_PENDING", "SECONDARY_EMAIL_VERIFIED", "SECONDARY_EMAIL_REMOVED"],
  earnings: ["EARNINGS_ACCESS_HIDDEN", "EARNINGS_ACCESS_RESTORED", "EARNINGS_ACCESS_BLOCKED"]
};
const groupLabels: Record<string, string> = { login: "Sign-ins & sessions", otp: "OTP", payout: "Payout access", biometric: "Biometrics", email: "Email & password", earnings: "Earnings access" };
const warning = new Set(["LOGIN_FAILED", "LOGIN_PASSKEY_FAILED", "OTP_FAILED", "OTP_LOCKED", "BIOMETRIC_ENROLL_FAILED", "PASSWORD_CHANGED", "EMAIL_CHANGED", "EARNINGS_ACCESS_HIDDEN", "EARNINGS_ACCESS_BLOCKED"]);

function hoursAgo(hours: number) {
  return new Date(Date.now() - hours * 60 * 60 * 1000);
}

/** Admin → Security audit: sign-ins, OTP, biometric enrollment, payout access, email changes. */
export default async function SecurityAuditPage({ searchParams }: { searchParams: Promise<{ group?: string; email?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const { group, email } = await searchParams;
  const where: Prisma.SecurityAuditEventWhereInput = {
    ...(group && groups[group] ? { action: { in: groups[group] } } : {}),
    ...(email ? { user: { email: { contains: email.trim().toLowerCase(), mode: "insensitive" } } } : {})
  };
  const since = hoursAgo(24);
  const [events, failedLogins24h, otpFailures24h] = await Promise.all([
    prisma.securityAuditEvent.findMany({ where, orderBy: { createdAt: "desc" }, take: 300, include: { user: { select: { email: true, role: true } } } }),
    prisma.securityAuditEvent.count({ where: { action: { in: ["LOGIN_FAILED", "LOGIN_PASSKEY_FAILED"] }, createdAt: { gte: since } } }),
    prisma.securityAuditEvent.count({ where: { action: { in: ["OTP_FAILED", "OTP_LOCKED"] }, createdAt: { gte: since } } })
  ]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Security audit")}</h1>
    <PortalNavigation type="admin" />
    <div className="portal-grid">
      <article className="portal-card"><p>{t("Failed sign-ins (24 h)")}</p><strong>{t.num(failedLogins24h)}</strong></article>
      <article className="portal-card"><p>{t("Failed / locked OTP (24 h)")}</p><strong>{t.num(otpFailures24h)}</strong></article>
    </div>
    <form method="get" style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "16px 0" }}>
      <select name="group" defaultValue={group ?? ""} aria-label={t("Event type")}>
        <option value="">{t("All events")}</option>
        {Object.entries(groupLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
      </select>
      <input name="email" type="search" defaultValue={email ?? ""} placeholder={t("User email")} aria-label={t("User email")} />
      <button className="button-primary" type="submit">{t("Filter")}</button>
      {(group || email) && <Link className="button-outline" href="/admin/security-audit">{t("Clear")}</Link>}
    </form>
    <section className="portal-card" style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead><tr style={{ textAlign: "left" }}><th scope="col">{t("Time (UTC)")}</th><th scope="col">{t("User")}</th><th scope="col">{t("Event")}</th><th scope="col">{t("Detail")}</th><th scope="col">{t("IP / device")}</th></tr></thead>
        <tbody>{events.map((event) => <tr key={event.id} style={{ borderTop: "1px solid #e2e8e4", verticalAlign: "top" }}>
          <td style={{ whiteSpace: "nowrap" }}>{event.createdAt.toISOString().replace("T", " ").slice(0, 19)}</td>
          <td>{event.user?.email ?? "—"}{event.user?.role ? <><br /><small>{t.status(event.user.role)}</small></> : null}</td>
          <td><strong style={{ color: warning.has(event.action) ? "#b42318" : undefined }}>{event.action}</strong></td>
          <td style={{ wordBreak: "break-word" }}>{event.detail ?? ""}</td>
          <td style={{ wordBreak: "break-word" }}><small>{event.ip ?? ""}<br />{event.userAgent?.slice(0, 120) ?? ""}</small></td>
        </tr>)}
        {!events.length && <tr><td colSpan={5}>{t("No events.")}</td></tr>}</tbody>
      </table>
    </section>
  </main>;
}
