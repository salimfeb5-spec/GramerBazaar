"use client";

import Link from "next/link";
import Image from "next/image";
import { FormEvent, useState } from "react";
import { Facebook, Instagram } from "lucide-react";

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
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Signup failed.");
      form.reset();
      setSignupMessage("You’re on the list. Thanks for being here!");
    } catch (error) {
      setSignupError(error instanceof Error ? error.message : "Signup failed. Please try again.");
    }
  }

  return (
    <>
      <section className="value-band" aria-label="Why shop with us">
        <div className="value-item"><span className="value-icon">✳</span><div><strong>Made close to home</strong><p>Discover independent makers and local favorites.</p></div></div>
        <div className="value-item"><span className="value-icon">♡</span><div><strong>Thoughtful finds</strong><p>Good things, chosen with care and a human touch.</p></div></div>
        <div className="value-item"><span className="value-icon">↗</span><div><strong>Here for your community</strong><p>Every order helps a small business grow.</p></div></div>
      </section>
      <section className="newsletter">
        <h2>Good things, delivered.</h2>
        <p>New finds, maker stories, and little surprises from the Bazaar.</p>
        <form onSubmit={subscribe}>
          <input type="email" name="email" placeholder="Your email address" aria-label="Email address" required />
          <button type="submit">Join the list</button>
        </form>
        {(signupMessage || signupError) && <p role={signupError ? "alert" : "status"}>{signupError || signupMessage}</p>}
      </section>
      <footer className="footer">
        <div className="footer-inner">
          <div className="footer-brand">
            <Link className="footer-brand-lockup" href="/" aria-label="GramerBazaar home">
              <Image src="/assets/logo/logo.png" alt="" width={34} height={34} />
              <span>GramerBazaar</span>
            </Link>
            <p>Bangladesh&apos;s online village marketplace.</p>
          </div>
          <nav className="footer-sections" aria-label="Footer navigation">
            {footerSections.map((section) => <section key={section.title}><h2>{section.title}</h2><ul>
              {section.links.map((link) => <li key={link.label}><Link href={link.href}>{link.label}</Link></li>)}
            </ul></section>)}
            {socialLinks.length > 0 && <section><h2>Social Media</h2><ul>
              {socialLinks.map(({ href, label, Icon }) => <li key={label}><a href={href} target="_blank" rel="noopener noreferrer"><Icon size={17} aria-hidden="true" /> {label} <span className="visually-hidden">(opens in a new tab)</span></a></li>)}
            </ul></section>}
          </nav>
          <section className="footer-apps"><h2>Mobile Apps</h2><p>Mobile apps are not currently available.</p><ul><li>Android app: not available</li><li>iOS app: not available</li></ul></section>
        </div>
        <div className="footer-bottom"><span>© {new Date().getFullYear()} GramerBazaar</span><Link href="/search">Shop</Link><Link href="/sell" prefetch={false}>Become a seller</Link><Link href="/admin">Admin</Link></div>
      </footer>
    </>
  );
}
