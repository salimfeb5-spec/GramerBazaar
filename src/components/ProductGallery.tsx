"use client";

import { SafeImage } from "@/components/SafeImage";
import Image from "next/image";
import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Play } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";

export type ProductGalleryItem = {
  type: "image" | "video";
  src: string;
  alt: string;
};

export function ProductGallery({ items, productName }: { items: ProductGalleryItem[]; productName: string }) {
  const { t } = useI18n();
  const [activeIndex, setActiveIndex] = useState(0);
  const touchStartX = useRef<number | null>(null);
  const activeItem = items[activeIndex];

  if (!activeItem) return null;

  function showPrevious() {
    setActiveIndex((index) => (index - 1 + items.length) % items.length);
  }

  function showNext() {
    setActiveIndex((index) => (index + 1) % items.length);
  }

  return <section
    className="product-media-gallery"
    aria-label={`${productName} media gallery`}
    tabIndex={0}
    onKeyDown={(event) => {
      if (items.length < 2 || event.target instanceof HTMLVideoElement) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        showPrevious();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        showNext();
      }
    }}
  >
    <div
      className="product-gallery-stage"
      onTouchStart={(event) => { touchStartX.current = event.touches[0]?.clientX ?? null; }}
      onTouchEnd={(event) => {
        const startX = touchStartX.current;
        const endX = event.changedTouches[0]?.clientX;
        touchStartX.current = null;
        if (activeItem.type !== "image" || startX === null || endX === undefined || items.length < 2) return;
        const delta = endX - startX;
        if (Math.abs(delta) > 45) delta > 0 ? showPrevious() : showNext();
      }}
    >
      {activeItem.type === "video"
        ? <video key={activeItem.src} className="product-gallery-video" controls playsInline preload="metadata" src={activeItem.src}>{t("Your browser does not support product video.")}</video>
        : <SafeImage
            key={activeItem.src}
            className="product-gallery-image"
            src={activeItem.src}
            alt={activeItem.alt}
            fill
            sizes="(max-width: 700px) 100vw, 55vw"
          />}
      {items.length > 1 && <>
        <button className="product-gallery-arrow product-gallery-previous" type="button" onClick={showPrevious} aria-label={t("Previous product media")}><ChevronLeft size={22} /></button>
        <button className="product-gallery-arrow product-gallery-next" type="button" onClick={showNext} aria-label={t("Next product media")}><ChevronRight size={22} /></button>
      </>}
    </div>
    {items.length > 1 && <div className="product-media-thumbnails" aria-label={t("Choose product media")}>
      {items.map((item, index) => <button
        className={`product-media-thumbnail${index === activeIndex ? " is-active" : ""}`}
        key={`${item.type}-${index}-${item.src}`}
        type="button"
        aria-label={item.type === "video" ? `Play ${productName} video` : `Show ${item.alt}`}
        aria-pressed={index === activeIndex}
        onClick={() => setActiveIndex(index)}
      >
        {item.type === "video"
          ? <span className="product-video-thumbnail"><Play size={22} fill="currentColor" /><span>{t("Video")}</span></span>
          : <SafeImage src={item.src} alt="" fill sizes="120px" />}
      </button>)}
    </div>}
  </section>;
}
