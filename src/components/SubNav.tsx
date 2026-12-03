import Link from "next/link";
import { getT } from "@/lib/i18n/server";

/** Small tab row inside a marketing tool (e.g. Overview · Queue · Analytics). */
export async function SubNav({ items, current, label }: { items: Array<[string, string]>; current: string; label: string }) {
  const t = await getT();
  return <nav aria-label={t(label)} className="mk-subnav">
    {items.map(([href, text]) => <Link key={href} href={href} aria-current={href === current ? "page" : undefined} className={href === current ? "is-current" : undefined}>{t(text)}</Link>)}
  </nav>;
}
