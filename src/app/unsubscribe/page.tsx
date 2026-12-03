import Link from "next/link";
import { UnsubscribeForm } from "@/components/UnsubscribeForm";
import { noIndexMetadata } from "@/lib/seo";

export const metadata = { ...noIndexMetadata, title: "Unsubscribe from marketing", referrer: "no-referrer" as const };

export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <main className="subpage"><h1>Marketing emails</h1>
    <UnsubscribeForm token={token ?? ""} />
    <p><Link href="/account/marketing-preferences">Manage preferences</Link></p>
  </main>;
}
