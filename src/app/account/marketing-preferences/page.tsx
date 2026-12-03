import { redirect } from "next/navigation";
import { MarketingPreferencesForm } from "@/components/MarketingPreferencesForm";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { noIndexMetadata } from "@/lib/seo";

export const metadata = { ...noIndexMetadata, title: "Marketing preferences" };

export default async function MarketingPreferencesPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login?callbackUrl=/account/marketing-preferences");
  if (session.user.role !== "CUSTOMER") redirect("/account");
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { marketingEmailsEnabled: true } });
  if (!user) throw new Error("Customer account not found.");
  return <main className="subpage"><h1>Marketing preferences</h1><MarketingPreferencesForm initialEnabled={user.marketingEmailsEnabled} /></main>;
}
