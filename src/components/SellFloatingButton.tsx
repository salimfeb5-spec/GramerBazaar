"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Store } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";

/** Same pages as the AI button, plus seller/admin areas and the sell flow itself. */
const HIDDEN_ON = ["/checkout", "/cart", "/login", "/register", "/forgot-password", "/reset-password", "/order-status", "/sell", "/vendor", "/admin", "/affiliate"];

/**
 * Mobile-only floating "পণ্য বিক্রি করুন / Sell Products" button, bottom-left (the AI button is bottom-right).
 * /sell/start sends each visitor to the right place: sign in first, then Add Product (vendor),
 * Admin Add Product (Master Admin / Sub-Admin) or Become a Seller (customer).
 */
export function SellFloatingButton() {
  const { t } = useI18n();
  const pathname = usePathname() ?? "";
  if (HIDDEN_ON.some((path) => pathname === path || pathname.startsWith(`${path}/`)) || pathname.includes("/label") || pathname.includes("/packing-slip")) return null;
  return <Link className="floating-sell" href="/sell/start" prefetch={false} aria-label={t("Sell Products")}><Store size={16} aria-hidden="true" /> {t("Sell Products")}</Link>;
}
