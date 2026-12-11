import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { listCouponSlots } from "@/lib/coupons";
import { getT } from "@/lib/i18n/server";
import { CouponManager } from "./CouponManager";
import "../dropbazar/dropbazar.css";

export const dynamic = "force-dynamic";

/** Admin → Orders & Customers → Coupon: exactly 5 coupon slots. Admin and Sub-Admin. */
export default async function AdminCouponsPage() {
  const t = await getT();
  await requireAdmin();
  const slots = await listCouponSlots(prisma);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Orders & Customers")}</span>
    <h1>{t("Coupon")}</h1>
    <PortalNavigation type="admin" />
    <p className="subpage-lead">{t("Five coupon slots. Customers enter the code at checkout and get the discount on the order total. No expiry, no usage limit, works on all products. Leave the code empty to turn a slot off.")}</p>
    <div className="dbz" style={{ marginTop: 20 }}>
      <section className="dbz-card"><CouponManager initial={slots} /></section>
    </div>
  </main>;
}
