"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { AdminNavIcon } from "@/components/AdminNavIcon";
import { activeAdminHref, type AdminNavGroup } from "@/lib/admin-nav";

/** Admin / Sub-Admin navigation: six sections, each opening a menu of its pages. */
export function AdminNavMenu({ groups }: { groups: AdminNavGroup[] }) {
  const { t } = useI18n();
  const pathname = usePathname() ?? "/admin";
  const active = activeAdminHref(pathname, groups);
  // The open menu belongs to the page it was opened on, so it closes by itself after navigation.
  const [opened, setOpened] = useState<{ id: string; path: string } | null>(null);
  const open = opened?.path === pathname ? opened.id : null;
  const setOpen = (id: string | null) => setOpened(id ? { id, path: pathname } : null);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) setOpened(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  const current = groups.flatMap((group) => group.items).find((item) => item.href === active);
  return <nav ref={ref} className="admin-nav" aria-label={t("Admin dashboard")}>
    <div className="admin-nav-bar">
      {groups.map((group) => {
        const isActive = group.items.some((item) => item.href === active);
        return <div className={`admin-nav-group${isActive ? " is-active" : ""}${open === group.id ? " is-open" : ""}`} key={group.id}>
          <button type="button" className="admin-nav-trigger" aria-expanded={open === group.id} aria-controls={`admin-nav-${group.id}`} onClick={() => setOpen(open === group.id ? null : group.id)}>
            <AdminNavIcon name={group.items[0].icon} size={16} />
            <span>{t(group.label)}</span>
            <ChevronDown size={14} aria-hidden="true" className="admin-nav-chevron" />
          </button>
          {open === group.id ? <div className="admin-nav-panel" id={`admin-nav-${group.id}`}>
            <p className="admin-nav-panel-title">{t(group.label)}</p>
            <ul>{group.items.map((item) => <li key={item.href}>
              <Link href={item.href} className={item.href === active ? "is-current" : undefined} aria-current={item.href === active ? "page" : undefined} onClick={() => setOpen(null)}>
                <span className="admin-nav-icon"><AdminNavIcon name={item.icon} size={17} /></span>{t(item.label)}
              </Link>
            </li>)}</ul>
          </div> : null}
        </div>;
      })}
    </div>
    {current && current.href !== "/admin" ? <p className="admin-nav-crumb"><Link href="/admin">{t("Dashboard")}</Link> <span aria-hidden="true">›</span> {t(groups.find((group) => group.items.includes(current))?.label ?? "")} <span aria-hidden="true">›</span> <strong>{t(current.label)}</strong></p> : null}
  </nav>;
}

/** Overview page: every section as a card grid of its pages. */
export function AdminDashboardSections({ groups }: { groups: AdminNavGroup[] }) {
  const { t } = useI18n();
  return <div className="admin-sections">
    {groups.map((group) => <section className={`admin-section admin-section-${group.id}`} key={group.id} aria-labelledby={`admin-section-${group.id}`}>
      <h2 id={`admin-section-${group.id}`}>{t(group.label)}</h2>
      <div className="admin-section-links">{group.items.map((item) => <Link key={item.href} href={item.href} className="admin-section-link">
        <span className="admin-nav-icon"><AdminNavIcon name={item.icon} size={20} /></span>
        <span>{t(item.label)}</span>
      </Link>)}</div>
    </section>)}
  </div>;
}
