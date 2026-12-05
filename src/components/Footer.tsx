"use client";

import Link from "next/link";
import Image from "next/image";
import { FormEvent, useState } from "react";
import { Facebook, Instagram } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";

// GramerBazaar's own social pages; a link is shown only once its URL is configured.
const socialLinks = [
  { href: process.env.NEXT_PUBLIC_FACEBOOK_PAGE_URL?.trim(), label: "Facebook", Icon: Facebook },
  { href: process.env.NEXT_PUBLIC_INSTAGRAM_URL?.trim(), label: "Instagram", Icon: Instagram }
].filter((link): link is { href: string; label: string; Icon: typeof Facebook } => Boolean(link.href));

const footerSections = [
  { title: "About Us", links: [
    { label: "About Us", href: "/info/about" }, { label: "Contact Us", href: "/help" },
    { label: "FAQ", href: "/info/faq" }, { label: "Affiliate Program", href: "/info/affiliate" }
  ] },
  { title: "Policies", links: [
    { label: "Terms & Conditions", href: "/info/terms" }, { label: "Privacy Policy", href: "/info/privacy" },
    { label: "Cookie Policy", href: "/info/cookies" }, { label: "Billing Policy", href: "/info/billing" },
    { label: "Refund & Return Policy", href: "/info/returns" }, { label: "Shipping Policy", href: "/info/shipping" }
  ] },
  { title: "Resources", links: [
    { label: "Help Center", href: "/info/help" }, { label: "Support", href: "/support" },
    { label: "Track Order", href: "/orders" }
  ] }
];

export function Footer() {
  const { t } = useI18n();
  const [signupMessage, setSignupMessage] = useState("");
  const [signupError, setSignupError] = useState("");

  async function subscribe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setSignupMessage("");
    setSignupError("");
    try {
      const response = await fetch("/api/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: new FormData(form).get("email") })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : t("Signup failed."));
      form.reset();
      setSignupMessage(t("You’re on the list. Thanks for being here!"));
    } catch (error) {
      setSignupError(error instanceof Error ? error.message : t("Signup failed. Please try again."));
    }
  }

  return (
    <>
      <section className="value-band" aria-label={t("Why shop with us")}>
        <div className="value-item"><span className="value-icon">✳</span><div><strong>{t("Made close to home")}</strong><p>{t("Discover independent makers and local favorites.")}</p></div></div>
        <div className="value-item"><span className="value-icon">♡</span><div><strong>{t("Thoughtful finds")}</strong><p>{t("Good things, chosen with care and a human touch.")}</p></div></div>
        <div className="value-item"><span className="value-icon">↗</span><div><strong>{t("Here for your community")}</strong><p>{t("Every order helps a small business grow.")}</p></div></div>
      </section>
      <section className="newsletter">
        <h2>{t("Good things, delivered.")}</h2>
        <p>{t("New finds, maker stories, and little surprises from the Bazaar.")}</p>
        <form onSubmit={subscribe}>
          <input type="email" name="email" placeholder={t("Your email address")} aria-label={t("Email address")} required />
          <button type="submit">{t("Join the list")}</button>
        </form>
        {(signupMessage || signupError) && <p role={signupError ? "alert" : "status"}>{signupError || signupMessage}</p>}
      </section>
      <footer className="footer">
        <div className="footer-inner">
          <div className="footer-brand">
            <Link className="footer-brand-lockup" href="/" aria-label={t("GramerBazaar home")}>
              <Image className="footer-logo-full" src="/assets/logo/gramerbazaar-logo.png" alt="GramerBazaar" width={900} height={517} sizes="160px" />
            </Link>
            <p>{t("Bangladesh's online village marketplace.")}</p>
          </div>
          <nav className="footer-sections" aria-label={t("Footer navigation")}>
            {footerSections.map((section) => <section key={section.title}><h2>{t(section.title)}</h2><ul>
              {section.links.map((link) => <li key={link.label}><Link href={link.href}>{t(link.label)}</Link></li>)}
            </ul></section>)}
            {socialLinks.length > 0 && <section><h2>{t("Social Media")}</h2><ul>
              {socialLinks.map(({ href, label, Icon }) => <li key={label}><a href={href} target="_blank" rel="noopener noreferrer"><Icon size={17} aria-hidden="true" /> {t(label)} <span className="visually-hidden">{t("(opens in a new tab)")}</span></a></li>)}
            </ul></section>}
          </nav>
          <section className="footer-apps"><h2>{t("Mobile Apps")}</h2><p>{t("Mobile apps are not currently available.")}</p><ul><li>{t("Android app: not available")}</li><li>{t("iOS app: not available")}</li></ul></section>
        </div>
        <div className="footer-bottom"><span>© {t.digits(new Date().getFullYear())} GramerBazaar</span><Link href="/search">{t("Shop")}</Link><Link href="/sell" prefetch={false}>{t("Become a seller")}</Link><Link href="/admin">{t("Admin")}</Link><span className="footer-font-credit">{t("Web font")} - <a href="https://lipighor.com" target="_blank" rel="noopener">lipighor.com</a></span></div>
      </footer>
    </>
  );
}
