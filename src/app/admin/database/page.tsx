import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/portal-access";

export default async function AdminDatabaseRedirect({ searchParams }: { searchParams: Promise<{ section?: string }> }) {
  await requireAdmin();
  redirect((await searchParams).section === "vendors" ? "/admin/vendors" : "/admin/users");
}
