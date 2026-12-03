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

export function Header() {
  const { count, clearCart, error: cartError } = useCart();
  const { data: session } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const isVendor = session?.user?.role === "VENDOR";
  const isAdmin = isAdminRole(session?.user?.role);
  const isAffiliate = session?.user?.role === "AFFILIATE";
  const profileHref = isVendor ? "/vendor/profile" : isAdmin ? "/admin/profile" : "/account/profile";
  const ordersHref = isVendor ? "/vendor/orders" : isAdmin ? "/admin/orders" : "/orders";
  const notificationsHref = isVendor ? "/vendor/notifications" : "/account/notifications";
  const displayName = session?.user?.displayName || session?.user?.name || session?.user?.email?.split("@")[0] || "Profile";

  return (
    <>
      <div className="announcement" role="note">✅ Secure &amp; Trusted | ✅ Cash on Delivery Across Bangladesh | ✅ Dhaka Delivery in 1–2 Days</div>
      <header className="site-header">
        <div className="header-main">
          {pathname !== "/" && <button className="header-back" type="button" onClick={() => { if (window.history.length > 1) router.back(); else router.push("/"); }} aria-label="Go back"><ArrowLeft size={18} aria-hidden="true" /><span>Back</span></button>}
          <Link className="brand" href="/" aria-label="GramerBazaar home">
            <Image className="brand-logo" src="/assets/logo/logo.png" alt="" width={42} height={42} priority />
            <span className="brand-copy">
              <Image className="brand-wordmark" src="/assets/branding/gramerbazaar-wordmark.svg" alt="GramerBazaar" width={205} height={42} priority />
              <span className="brand-slogan">Bangladesh&apos;s online village marketplace</span>
            </span>
          </Link>
          <MarketplaceSearch />
          <div className="header-actions">
            <ThemeToggle />
            {session?.user?.id && <NotificationBell />}
            {session?.user?.id ? <>
              <details className="profile-menu">
                <summary className="header-action profile-menu-trigger" aria-label={`Open profile menu for ${displayName}`}>
                  <span className="header-profile-avatar">{session.user.image
                    ? <Image src={session.user.image} alt="" width={30} height={30} unoptimized />
                    : <UserRound size={17} aria-hidden="true" />}</span>
                  <span className="header-profile-name">{displayName}</span>
                </summary>
                <div className="profile-menu-panel">
                  <Link href={profileHref}><UserRound size={16} />View Profile</Link>
                  {isAffiliate ? <Link href="/affiliate"><ClipboardList size={16} />Affiliate account</Link> : <Link href={ordersHref}><ClipboardList size={16} />Orders</Link>}
                  <Link href={notificationsHref}><Bell size={16} />Notifications</Link>
                  <Link href={profileHref}><Settings size={16} />Settings</Link>
                  {isOwnerRole(session.user.role) && <Link href="/admin/settings/sub-admins"><UsersRound size={16} />Sub-Admin Management</Link>}
                  <button type="button" onClick={async () => { if (await clearCart()) await signOut({ callbackUrl: "/" }); }}><LogOut size={16} />Logout</button>
                </div>
              </details>
            </> : <Link className="header-action" href="/login"><UserRound size={17} /><span>Sign In</span></Link>}
            <Link className="header-action" href="/cart" aria-label={`Shopping bag, ${count} items`}>
              <ShoppingBag size={18} /><span>Bag</span>{count > 0 && <span className="cart-count">{count}</span>}
            </Link>
            {cartError && <span role="alert" className="cart-sync-error">{cartError}</span>}
          </div>
        </div>
        <nav className="category-nav" aria-label="Main navigation">
          <Link href="/" className={pathname === "/" ? "is-active" : undefined}>Home</Link>
          <Link href="/search">Discover</Link>
          <Link href="/search">Categories</Link>
          {categories.map((category) => <Link href={`/categories/${category.slug}`} key={category.slug} className={pathname === `/categories/${category.slug}` ? "is-active" : undefined}>{category.name}</Link>)}
          <Link href="/vendors" className={pathname.startsWith("/vendors") ? "is-active" : undefined}>Vendors</Link>
          <span className="nav-spacer" />
          <Link className="nav-sell" href="/sell" prefetch={false}>{isVendor ? "Sell Products" : "Sell on GramerBazaar"}<span aria-hidden="true"> ↗</span></Link>
        </nav>
      </header>
    </>
  );
}
