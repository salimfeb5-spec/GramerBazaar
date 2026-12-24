import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { isAdminRole } from "@/lib/admin-roles";

export const dynamic = "force-dynamic";

/** Target of the mobile "Sell Products" button: routes by role, signing in first when needed. */
export default async function SellStartPage() {
  const session = await auth();
  const role = session?.user?.role;
  if (!session?.user?.id) redirect(`/login?callbackUrl=${encodeURIComponent("/sell/start")}`);
  if (isAdminRole(role)) redirect("/admin/catalog/new");
  if (role === "VENDOR") redirect("/vendor/products/new");
  redirect("/sell");
}
