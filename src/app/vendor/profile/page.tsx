import { ProfileForm, type ProfileData } from "@/components/ProfileForm";
import { PortalNavigation } from "@/components/PortalNavigation";
import { prisma } from "@/lib/prisma";
import { requireVendor } from "@/lib/portal-access";
import { FacebookAccountSettings } from "@/components/FacebookAccountSettings";
import { redirect } from "next/navigation";
import { MARKET_COUNTRY } from "@/lib/market";
import { getT } from "@/lib/i18n/server";

export default async function VendorProfilePage({ searchParams }: { searchParams: Promise<{ connect?: string }> }) {
  const t = await getT();
  const { vendor, session } = await requireVendor();
  const { connect } = await searchParams;
  if (connect === "complete" || connect === "refresh") redirect(vendor.hideEarningsTab ? "/vendor?earnings=hidden" : `/vendor/earnings?connect=${connect}`);
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { name: true, firstName: true, lastName: true, phone: true, email: true, about: true, image: true }
  });
  if (!user) throw new Error("Vendor account profile was not found.");
  const nameParts = (user.name ?? "").trim().split(/\s+/).filter(Boolean);
  const profile: ProfileData = {
    role: "VENDOR",
    firstName: user.firstName ?? nameParts[0] ?? "",
    lastName: user.lastName ?? nameParts.slice(1).join(" "),
    phone: user.phone ?? "",
    email: user.email ?? "",
    about: user.about ?? "",
    image: user.image,
    addressLine: vendor.addressLine ?? "",
    addressLine2: vendor.addressLine2 ?? "",
    city: vendor.city ?? "",
    state: vendor.state ?? "",
    district: vendor.district ?? "",
    postalCode: vendor.postalCode ?? "",
    country: vendor.countryCode || MARKET_COUNTRY
  };
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller studio")}</span>
    <h1>{t("Profile settings")}</h1>
    <PortalNavigation type="vendor" />
    <ProfileForm profile={profile} />
    <FacebookAccountSettings userId={session.user.id} returnTo="/vendor/profile" />
  </main>;
}
