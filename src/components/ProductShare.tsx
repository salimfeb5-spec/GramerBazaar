"use client";

import { Link2, Mail, Share2 } from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { FaFacebook, FaFacebookMessenger, FaInstagram, FaLinkedin, FaPinterest, FaTiktok, FaWhatsapp, FaXTwitter } from "react-icons/fa6";
import { useI18n } from "@/components/I18nProvider";

type ProductShareProps = {
  productName: string;
  url: string;
  price?: string;
  description?: string;
  image?: string;
};

type ShareLink = { label: string; icon: ReactNode; href: string; external?: boolean };

export function ProductShare({ productName, url, price, description, image }: ProductShareProps) {
  const { t } = useI18n();
  const [message, setMessage] = useState("");
  const canNativeShare = useSyncExternalStore(() => () => {}, () => "share" in navigator, () => false);

  const shareText = `${[productName, price].filter(Boolean).join(" - ")} on GramerBazaar`;
  const shortDescription = description ? description.replace(/\s+/g, " ").slice(0, 160) : "";
  const u = encodeURIComponent(url);
  const shareTextParam = encodeURIComponent(shareText);
  const messengerAppId = process.env.NEXT_PUBLIC_FACEBOOK_APP_ID;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage(t("Link copied successfully"));
      return true;
    } catch {
      setMessage(t("We could not copy the link. Please copy the product URL from your browser."));
      return false;
    }
  }

  async function nativeShare() {
    setMessage("");
    try {
      await navigator.share({ title: productName, text: [shareText, shortDescription].filter(Boolean).join(". "), url });
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) setMessage(t("Sharing could not be opened. Please choose a share option."));
    }
  }

  /**
   * Instagram and TikTok have no web "share a link" URL, so we never fake one: on phones the device share sheet
   * opens (the customer picks Instagram / TikTok there); elsewhere the link is copied with a hint to paste it.
   */
  async function appShare(app: "Instagram" | "TikTok") {
    setMessage("");
    if (canNativeShare) {
      try {
        await navigator.share({ title: productName, text: shareText, url });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    if (await copyLink()) setMessage(t("Link copied. Open {app} and paste it into your story, bio or message.", { app }));
  }

  async function messenger() {
    if (messengerAppId) {
      window.open(`https://www.facebook.com/dialog/send?link=${u}&app_id=${encodeURIComponent(messengerAppId)}&redirect_uri=${u}`, "_blank", "noopener,noreferrer");
    } else if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
      window.location.href = `fb-messenger://share/?link=${u}`;
    } else if (await copyLink()) {
      setMessage(t("Link copied. Paste it into Messenger to share."));
    }
  }

  const links: ShareLink[] = [
    { label: "Facebook", icon: <FaFacebook size={20} color="#1877F2" aria-hidden="true" />, href: `https://www.facebook.com/sharer/sharer.php?u=${u}&quote=${shareTextParam}`, external: true },
    { label: "X (Twitter)", icon: <FaXTwitter size={19} color="#111111" aria-hidden="true" />, href: `https://twitter.com/intent/tweet?url=${u}&text=${shareTextParam}`, external: true },
    { label: "WhatsApp", icon: <FaWhatsapp size={21} color="#25D366" aria-hidden="true" />, href: `https://wa.me/?text=${shareTextParam}%20${u}`, external: true },
    { label: "Pinterest", icon: <FaPinterest size={21} color="#E60023" aria-hidden="true" />, href: `https://www.pinterest.com/pin/create/button/?url=${u}&description=${shareTextParam}${image ? `&media=${encodeURIComponent(image)}` : ""}`, external: true },
    { label: "LinkedIn", icon: <FaLinkedin size={20} color="#0A66C2" aria-hidden="true" />, href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}`, external: true },
    { label: "Email", icon: <Mail size={20} color="#475569" aria-hidden="true" />, href: `mailto:?subject=${encodeURIComponent(`${productName} on GramerBazaar`)}&body=${encodeURIComponent([shareText, shortDescription, url].filter(Boolean).join("\n"))}` }
  ];
  const anchor = (item: ShareLink) => <a key={item.label} className="share-icon" href={item.href} {...(item.external ? { target: "_blank", rel: "noopener noreferrer" } : {})} aria-label={item.label === "Email" ? t("Share by email") : `Share on ${item.label}`} title={item.label}>{item.icon}</a>;

  return <div className="product-share">
    <div className="share-icons" role="group" aria-label={t("Share this product")}>
      <span className="share-label"><Share2 size={15} aria-hidden="true" />{" "}{t("Share")}</span>
      {links.slice(0, 3).map(anchor)}
      <button className="share-icon" type="button" onClick={messenger} aria-label={t("Share on Messenger")} title={t("Messenger")}><FaFacebookMessenger size={20} color="#0A7CFF" aria-hidden="true" /></button>
      <button className="share-icon" type="button" onClick={() => void appShare("Instagram")} aria-label={t("Share on Instagram")} title="Instagram"><FaInstagram size={20} color="#E1306C" aria-hidden="true" /></button>
      <button className="share-icon" type="button" onClick={() => void appShare("TikTok")} aria-label={t("Share on TikTok")} title="TikTok"><FaTiktok size={19} color="#111111" aria-hidden="true" /></button>
      {links.slice(3).map(anchor)}
      <button className="share-icon" type="button" onClick={copyLink} aria-label={t("Copy link")} title={t("Copy link")}><Link2 size={20} color="#475569" aria-hidden="true" /></button>
      {canNativeShare && <button className="share-icon share-native" type="button" onClick={nativeShare} aria-label={t("Share using your device")} title={t("More options")}><Share2 size={19} color="#475569" aria-hidden="true" /></button>}
    </div>
    {message && <p className="product-share-message" role="status" aria-live="polite">{message}</p>}
  </div>;
}
