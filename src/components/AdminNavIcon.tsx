import { Banknote, BadgePercent, FolderTree, BarChart3, Bot, Boxes, Building2, ClipboardCheck, CreditCard, FileLock2, Globe2, HandCoins, HeartPulse, Home, KeyRound, LayoutDashboard, LifeBuoy, Megaphone, PackageCheck, PackageOpen, PackagePlus, PackageSearch, Plane, RotateCcw, Scale, Settings2, Share2, ShieldCheck, ShoppingBag, Star, Store, Truck, UserCog, Users, Wallet } from "lucide-react";
import type { AdminNavIcon as IconName } from "@/lib/admin-nav";

const icons: Record<IconName, typeof Home> = {
  overview: LayoutDashboard, analytics: BarChart3, ai: Bot,
  orders: ShoppingBag, returns: RotateCcw, disputes: Scale, health: HeartPulse, coupon: BadgePercent, support: LifeBuoy, paymentSettings: CreditCard, codSettlements: Banknote,
  users: Users, vendors: Store, stores: Building2, affiliates: Share2, affiliatePayouts: HandCoins, payouts: Wallet, settings: Settings2, subAdmins: UserCog,
  products: Boxes, addProduct: PackagePlus, categories: FolderTree, approvals: ClipboardCheck, shipping: Truck, cj: Plane, dropbazar: PackageCheck, dropshippingBd: PackageOpen, resellapi: PackageSearch, merchant: Globe2,
  homepage: Home, marketing: Megaphone, social: Share2, reviews: Star,
  audit: FileLock2, security: ShieldCheck, password: KeyRound
};

export function AdminNavIcon({ name, size = 18 }: { name: IconName; size?: number }) {
  const Icon = icons[name] ?? CreditCard;
  return <Icon size={size} aria-hidden="true" />;
}
