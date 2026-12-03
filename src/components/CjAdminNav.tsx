import Link from "next/link";
import { getT } from "@/lib/i18n/server";

const links = [["/admin/cj", "Dashboard"], ["/admin/cj/orders", "Orders"], ["/admin/cj/products", "Products"], ["/admin/cj/products/import", "Find & import"], ["/admin/cj/reports", "Profit reports"], ["/admin/cj/jobs", "Jobs & sync"], ["/admin/cj/logs", "Logs"], ["/admin/cj/settings", "Settings"]] as const;

/** Admin → CJ Integration sub-navigation. */
export async function CjAdminNav({ current }: { current: (typeof links)[number][0] }) {
  const t = await getT();
  return <nav aria-label={t("CJ Integration")} style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0 20px" }}>
    {links.map(([href, label]) => <Link key={href} href={href} className={href === current ? "button-primary" : "button-outline"} aria-current={href === current ? "page" : undefined}>{t(label)}</Link>)}
  </nav>;
}
