import { ProfileForm, type ProfileData } from "@/components/ProfileForm";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { FacebookAccountSettings } from "@/components/FacebookAccountSettings";
import { EmailRequestForm } from "@/components/EmailRequestForm";
import { MARKET_COUNTRY } from "@/lib/market";
import { getT } from "@/lib/i18n/server";

export default async function CustomerProfilePage() {
  const t = await getT();
  const session = await auth();
  if (!session?.user?.id) redirect("/login?callbackUrl=/account/profile");
  if (session.user.role === "VENDOR") redirect("/vendor/profile");
  if (session.user.role !== "CUSTOMER" && session.user.role !== "AFFILIATE") redirect("/admin");
  const account = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      name: true,
      firstName: true,
      lastName: true,
      email: true,
      emailVerified: true,
      phone: true,
      about: true,
      image: true,
      registrationCountry: true,
      registrationState: true,
      registrationDistrict: true,
      vipGrantedAt: true,
      addresses: {
        where: { isDefault: true },
        select: { addressLine: true, addressLine2: true, city: true, state: true, district: true, postalCode: true, country: true },
        take: 1
      }
    }
  });
  if (!account) throw new Error("Customer account profile was not found.");
  const nameParts = (account.name ?? "").trim().split(/\s+/).filter(Boolean);
  const address = account.addresses[0];
  const profile: ProfileData = {
    role: "CUSTOMER",
    isVip: Boolean(account.vipGrantedAt),
    firstName: account.firstName ?? nameParts[0] ?? "",
    lastName: account.lastName ?? nameParts.slice(1).join(" "),
    phone: account.phone ?? "",
    email: account.email ?? "",
    about: account.about ?? "",
    image: account.image,
    addressLine: address?.addressLine ?? "",
    addressLine2: address?.addressLine2 ?? "",
    city: address?.city ?? "",
    state: address?.state ?? account.registrationState ?? "",
    district: address?.district ?? account.registrationDistrict ?? "",
    postalCode: address?.postalCode ?? "",
    country: address?.country ?? account.registrationCountry ?? MARKET_COUNTRY
  };
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Your account")}</span>
    <h1>{t("Profile settings")}</h1>
    <ProfileForm profile={profile} />
    {!account.emailVerified && account.email && <EmailRequestForm mode="verification" initialEmail={account.email} />}
    <FacebookAccountSettings userId={session.user.id} returnTo="/account/profile" />
  </main>;
}
