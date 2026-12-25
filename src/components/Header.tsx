"use client";

import Link from "next/link";
import Image from "next/image";
import { ArrowLeft, ClipboardList, LogOut, ShoppingBag, UserRound, Settings, Bell, UsersRound } from "lucide-react";
import { useCart } from "@/components/CartProvider";
import { signOut, useSession } from "next-auth/react";
import { MarketplaceSearch } from "@/components/MarketplaceSearch";
import { categories } from "@/lib/catalog";
import { NotificationBell } from "@/components/NotificationBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import { usePathname, useRouter } from "next/navigation";
import { isAdminRole, isOwnerRole } from "@/lib/admin-roles";
import { useI18n } from "@/components/I18nProvider";
import { LanguageToggle } from "@/components/LanguageToggle";
import { categoryLabel } from "@/lib/i18n/categories";

export function Header() {
  const { count, clearCart, error: cartError } = useCart();
  const { data: session } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const { t, locale } = useI18n();
  const isVendor = session?.user?.role === "VENDOR";
  const isAdmin = isAdminRole(session?.user?.role);
  const isAffiliate = session?.user?.role === "AFFILIATE";
  const profileHref = isVendor ? "/vendor/profile" : isAdmin ? "/admin/profile" : "/account/profile";
  const ordersHref = isVendor ? "/vendor/orders" : isAdmin ? "/admin/orders" : "/orders";
  const notificationsHref = isVendor ? "/vendor/notifications" : "/account/notifications";
  const displayName = session?.user?.displayName || session?.user?.name || session?.user?.email?.split("@")[0] || t("Profile");

  return (
    <>
      <div className="announcement" role="note">{t("✅ Secure & Trusted | ✅ Cash on Delivery Across Bangladesh | ✅ Dhaka Delivery in 1–2 Days")}</div>
      <header className="site-header">
        <div className="header-main">
          {pathname !== "/" && <button className="header-back" type="button" onClick={() => { if (window.history.length > 1) router.back(); else router.push("/"); }} aria-label={t("Go back")}><ArrowLeft size={18} aria-hidden="true" /><span>{t("Back")}</span></button>}
          <Link className="brand" href="/" aria-label={t("GramerBazaar home")}>
            <Image className="brand-logo-full" src="/assets/logo/gramerbazaar-logo-v2.png" alt="GramerBazaar — বাংলাদেশের বিশ্বস্ত অনলাইন বাজার" width={900} height={467} sizes="(max-width: 640px) 120px, 160px" priority />
          </Link>
          <MarketplaceSearch />
          <div className="header-actions">
            <LanguageToggle />
            <ThemeToggle />
            {session?.user?.id && <NotificationBell />}
            {session?.user?.id ? <>
              <details className="profile-menu">
                <summary className="header-action profile-menu-trigger" aria-label={t("Open profile menu for {name}", { name: displayName })}>
                  <span className="header-profile-avatar">{session.user.image
                    ? <Image src={session.user.image} alt="" width={30} height={30} unoptimized />
                    : <UserRound size={17} aria-hidden="true" />}</span>
                  <span className="header-profile-name">{displayName}</span>
                </summary>
                <div className="profile-menu-panel">
                  <Link href={profileHref}><UserRound size={16} />{t("View Profile")}</Link>
                  {isAffiliate ? <Link href="/affiliate"><ClipboardList size={16} />{t("Affiliate account")}</Link> : <Link href={ordersHref}><ClipboardList size={16} />{t("Orders")}</Link>}
                  <Link href={notificationsHref}><Bell size={16} />{t("Notifications")}</Link>
                  <Link href={profileHref}><Settings size={16} />{t("Settings")}</Link>
                  {isOwnerRole(session.user.role) && <Link href="/admin/settings/sub-admins"><UsersRound size={16} />{t("Sub-Admin Management")}</Link>}
                  <button type="button" onClick={async () => { if (await clearCart()) await signOut({ callbackUrl: "/" }); }}><LogOut size={16} />{t("Logout")}</button>
                </div>
              </details>
            </> : <Link className="header-action" href="/login"><UserRound size={17} /><span>{t("Sign In")}</span></Link>}
            <Link className="header-action" href="/cart" aria-label={t("Shopping bag, {count} items", { count })}>
              <ShoppingBag size={18} /><span>{t("Bag")}</span>{count > 0 && <span className="cart-count">{t.num(count)}</span>}
            </Link>
            {cartError && <span role="alert" className="cart-sync-error">{cartError}</span>}
          </div>
        </div>
        <nav className="category-nav" aria-label={t("Main navigation")}>
          {/* Links scroll sideways on their own; the Sell button sits outside them so it is never pushed off screen. */}
          <div className="category-nav-links">
          <Link href="/" className={pathname === "/" ? "is-active" : undefined}>{t("Home")}</Link>
          <Link href="/search">{t("Discover")}</Link>
          <Link href="/search">{t("Categories")}</Link>
          {categories.map((category) => <Link href={`/categories/${category.slug}`} key={category.slug} className={pathname === `/categories/${category.slug}` ? "is-active" : undefined}>{categoryLabel(category.slug, category.name, locale)}</Link>)}
          <Link href="/vendors" className={pathname.startsWith("/vendors") ? "is-active" : undefined}>{t("Vendors")}</Link>
          </div>
          <Link className="nav-sell" href="/sell" prefetch={false} aria-label={isVendor ? t("Sell Products") : t("Sell on GramerBazaar")}>
            <span className="nav-sell-full" aria-hidden="true">{isVendor ? t("Sell Products") : t("Sell on GramerBazaar")}</span>
            <span className="nav-sell-short" aria-hidden="true">{t("Sell")}</span>
            <span aria-hidden="true"> ↗</span>
          </Link>
        </nav>
      </header>
    </>
  );
}
