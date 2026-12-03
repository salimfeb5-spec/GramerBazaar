"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, LayoutGrid, Search, ShoppingBag, UserRound } from "lucide-react";
import { useSession } from "next-auth/react";
import { useCart } from "@/components/CartProvider";

export function MobileNav() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const { count } = useCart();
  const role = session?.user?.role;
  const accountHref = !session?.user?.id ? "/login" : role === "VENDOR" ? "/vendor" : role === "ADMIN" || role === "SUB_ADMIN" ? "/admin" : role === "AFFILIATE" ? "/affiliate" : "/account";
  // Printable label and slip pages and the dashboards have their own layouts.
  if (pathname.startsWith("/admin") || pathname.includes("/label") || pathname.includes("/packing-slip")) return null;
  const items = [
    { href: "/", label: "Home", icon: Home, active: pathname === "/" },
    { href: "/categories/fashion", label: "Categories", icon: LayoutGrid, active: pathname.startsWith("/categories") },
    { href: "/search", label: "Search", icon: Search, active: pathname.startsWith("/search") },
    { href: "/cart", label: "Bag", icon: ShoppingBag, active: pathname.startsWith("/cart"), badge: count },
    { href: accountHref, label: session?.user?.id ? "Account" : "Sign In", icon: UserRound, active: pathname.startsWith("/account") || pathname.startsWith("/affiliate") || pathname === "/login" }
  ];
  return <nav className="mobile-nav" aria-label="Mobile navigation">
    {items.map(({ href, label, icon: Icon, active, badge }) => <Link key={label} href={href} className={active ? "is-active" : undefined} aria-current={active ? "page" : undefined}>
      <span className="mobile-nav-icon"><Icon size={21} aria-hidden="true" />{badge ? <span className="mobile-nav-badge">{badge}</span> : null}</span>
      <span>{label}</span>
    </Link>)}
  </nav>;
}
