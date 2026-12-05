import type { Metadata, Viewport } from "next";
import { Providers } from "@/components/Providers";
import { Assistant } from "@/components/Assistant";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { JsonLd } from "@/components/JsonLd";
import { absoluteUrl, defaultOgImage, homeDescription, homeTitle, organizationLogo, siteName, siteUrl } from "@/lib/seo";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import localFont from "next/font/local";
import { MobileNav } from "@/components/MobileNav";
import { MARKET_COUNTRY_NAME, MARKET_LOCALE, MARKET_OG_LOCALE } from "@/lib/market";
import { I18nProvider } from "@/components/I18nProvider";
import { getLocale } from "@/lib/i18n/server";
import { LOCALE_TAGS } from "@/lib/i18n/config";
import "./globals.css";
import { localizeMetadata } from "@/lib/seo";
import { createTranslator } from "@/lib/i18n/translate";

const bodyFont = Inter({ subsets: ["latin"], variable: "--font-body", weight: ["400", "500", "600", "700"], display: "swap" });
// Bengali script font: Li Ador Noirrit by Lipighor (self-hosted WOFF2, Unicode version).
// Licence: web-font use needs Lipighor's permission (admin@lipighor.com) and the footer credit "Web font - lipighor.com".
const bengaliFont = localFont({
  src: [
    { path: "../fonts/li-ador-noirrit/LiAdorNoirrit-Light.woff2", weight: "300", style: "normal" },
    { path: "../fonts/li-ador-noirrit/LiAdorNoirrit-Regular.woff2", weight: "400", style: "normal" },
    { path: "../fonts/li-ador-noirrit/LiAdorNoirrit-SemiBold.woff2", weight: "600", style: "normal" },
    { path: "../fonts/li-ador-noirrit/LiAdorNoirrit-Bold.woff2", weight: "700", style: "normal" }
  ],
  variable: "--font-bengali",
  display: "swap",
  fallback: ["Noto Sans Bengali", "Nirmala UI", "Vrinda", "system-ui", "sans-serif"]
});
const headingFont = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-heading", weight: ["500", "600", "700", "800"], display: "swap" });

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return localizeMetadata({
  metadataBase: new URL(siteUrl()),
  title: {
    default: homeTitle,
    template: `%s | ${siteName}`
  },
  description: homeDescription,
  applicationName: siteName,
  keywords: ["online shopping Bangladesh", "Bangladesh marketplace", "buy online Dhaka", "cash on delivery Bangladesh", "sell online Bangladesh", "handmade products Bangladesh", "gramer bazaar", siteName],
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 } },
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any", type: "image/x-icon" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" }
    ],
    apple: "/apple-touch-icon.png"
  },
  openGraph: {
    type: "website",
    siteName,
    locale: MARKET_OG_LOCALE,
    url: "/",
    title: homeTitle,
    description: homeDescription,
    images: [{ url: defaultOgImage, width: 1200, height: 630, alt: siteName }]
  },
  twitter: {
    card: "summary_large_image",
    title: homeTitle,
    description: homeDescription,
    images: [defaultOgImage]
  }
}, createTranslator(locale), locale);
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };

const siteSchema = [
  {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": absoluteUrl("/#organization"),
    name: siteName,
    url: absoluteUrl("/"),
    logo: absoluteUrl(organizationLogo),
    description: homeDescription,
    areaServed: { "@type": "Country", name: MARKET_COUNTRY_NAME }
  },
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": absoluteUrl("/#website"),
    name: siteName,
    url: absoluteUrl("/"),
    inLanguage: MARKET_LOCALE,
    publisher: { "@id": absoluteUrl("/#organization") },
    potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: `${absoluteUrl("/search")}?q={search_term_string}` }, "query-input": "required name=search_term_string" }
  }
];
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale();
  return (
    <html lang={LOCALE_TAGS[locale]} data-scroll-behavior="smooth" className={`${bodyFont.variable} ${headingFont.variable} ${bengaliFont.variable}`} suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: "try{document.documentElement.dataset.theme=localStorage.getItem('gramerbazaar-theme')==='dark'?'dark':'light'}catch(e){console.error('Could not restore theme',e)}" }} />
        <JsonLd data={siteSchema} />
        <I18nProvider initialLocale={locale}><Providers><Header />{children}<Assistant /><Footer /><MobileNav /></Providers></I18nProvider>
      </body>
    </html>
  );
}
