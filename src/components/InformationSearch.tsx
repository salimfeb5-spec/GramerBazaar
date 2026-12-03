"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import type { InformationSection } from "@/lib/information-pages";
import { useI18n } from "@/components/I18nProvider";

export function InformationSearch({ sections, isFaq }: { sections: InformationSection[]; isFaq: boolean }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const results = sections.filter((section) => `${section.heading} ${section.paragraphs.join(" ")}`.toLowerCase().includes(term));

  return <>
    <div className="information-search">
      <label htmlFor="information-search"><Search size={18} aria-hidden="true" />{" "}{t("Search")}{" "}{isFaq ? t("questions") : t("help")}</label>
      <input id="information-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={isFaq ? t("Search frequently asked questions") : t("Search help topics")} />
    </div>
    <div className={isFaq ? "information-sections" : "information-sections information-grid"}>
      {results.map((section) => isFaq
        ? <details className="information-card information-faq" key={section.heading}><summary>{section.heading}</summary>{section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}</details>
        : <section className="information-card" key={section.heading}><h2>{section.heading}</h2>{section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}</section>)}
      {!results.length && <p role="status">{t("No matching topics. Try another search or contact support.")}</p>}
    </div>
  </>;
}
