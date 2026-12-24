import Link from "next/link";
import { getT } from "@/lib/i18n/server";

const sections = [
  ["/admin/marketing", "Overview"],
  ["/admin/analytics", "Analytics"],
  ["/admin/marketing/audiences", "Audience Manager"],
  ["/admin/marketing/abandoned-carts", "Abandoned Carts"],
  ["/admin/marketing/campaigns", "Email Campaigns"],
  ["/admin/marketing/push", "Push Notifications"],
  ["/admin/marketing/traffic", "Social Media Traffic"],
  ["/admin/marketing/conversions", "Conversion Tracking"],
  ["/admin/marketing/google-merchant", "Google Merchant"],
  ["/admin/marketing/social-auto-post", "Social Auto Post"],
  ["/admin/marketing/vendor-engagement", "Vendor Engagement"],
  ["/admin/marketing/email-reminders", "Email Reminders"],
  ["/admin/marketing/seo-health", "SEO Health"],
  ["/admin/marketing/review-requests", "Review Requests"]
] as const;

/** Admin → Marketing section tabs. */
export async function MarketingNav({ current }: { current: string }) {
  const t = await getT();
  return <nav aria-label={t("Marketing sections")} style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "12px 0 16px" }}>
    {sections.map(([href, label]) => {
      const active = href === current || (href !== "/admin/marketing" && current.startsWith(`${href}/`));
      return <Link key={href} href={href} className={active ? "button-primary" : "button-outline"} aria-current={active ? "page" : undefined}>{t(label)}</Link>;
    })}
  </nav>;
}
