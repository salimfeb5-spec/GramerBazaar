import Link from "next/link";

/** Small tab row inside a marketing tool (e.g. Overview · Queue · Analytics). */
export function SubNav({ items, current, label }: { items: Array<[string, string]>; current: string; label: string }) {
  return <nav aria-label={label} className="mk-subnav">
    {items.map(([href, text]) => <Link key={href} href={href} aria-current={href === current ? "page" : undefined} className={href === current ? "is-current" : undefined}>{text}</Link>)}
  </nav>;
}
