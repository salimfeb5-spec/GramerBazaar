"use client";

import Image from "next/image";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { HeroSlideData } from "@/lib/catalog-server";
import { useI18n } from "@/components/I18nProvider";

export function HeroCarousel({ slides }: { slides: HeroSlideData[] }) {
  const { t } = useI18n();
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const [hidden, setHidden] = useState(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Restarting on activeIndex gives every slide a full 5s after manual navigation.
  useEffect(() => {
    if (paused || hidden || slides.length < 2) return;
    const timer = window.setTimeout(() => setActiveIndex((index) => (index + 1) % slides.length), 5000);
    return () => window.clearTimeout(timer);
  }, [paused, hidden, activeIndex, slides.length]);

  if (!slides.length) return null;
  const currentIndex = activeIndex % slides.length;
  const activeSlide = slides[currentIndex];
  const showSlide = (index: number) => setActiveIndex((index + slides.length) % slides.length);

  return <section className="hero-carousel" aria-label={t("Featured marketplace stories")} onPointerEnter={(event) => { if (event.pointerType === "mouse") setPaused(true); }} onPointerLeave={() => setPaused(false)}
    onTouchStart={(event) => { const touch = event.touches[0]; touchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null; }}
    onTouchEnd={(event) => {
      const start = touchStart.current;
      const touch = event.changedTouches[0];
      touchStart.current = null;
      if (!start || !touch || slides.length < 2) return;
      const dx = touch.clientX - start.x;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(touch.clientY - start.y) * 1.5) showSlide(currentIndex + (dx < 0 ? 1 : -1));
    }}>
    <div className="hero-track" style={{ transform: `translateX(-${currentIndex * 100}%)` }}>
      {slides.map((slide, index) => <article className="hero-slide" key={slide.id} aria-hidden={index !== currentIndex}>
        <Image className="hero-slide-image" src={slide.image} alt="" fill priority={index === 0} unoptimized={slide.image.startsWith("data:")} sizes="100vw" />
        <div className="hero-slide-overlay" />
        <div className="hero-copy">
          <span className="eyebrow">{t("Good finds. Good people.")}</span>
          {slide.title && <h2>{t(slide.title)}</h2>}
          {slide.subtitle && <p style={{ whiteSpace: "pre-line" }}>{t(slide.subtitle)}</p>}
          <div className="hero-buttons">{slide.buttonText && slide.buttonLink && <Link className="button-primary" href={slide.buttonLink === "/vendor" || slide.buttonLink === "/vendor/join" ? "/sell" : slide.buttonLink}>{t(slide.buttonText)}<ChevronRight size={15} /></Link>}<Link className="button-outline" style={{ color: "white", borderColor: "#ffffff66" }} href="/sell" prefetch={false}>{t("Start Selling Free")} <ChevronRight size={14} /></Link></div>
        </div>
      </article>)}
    </div>
    {slides.length > 1 && <>
      <button className="hero-arrow hero-arrow-prev" type="button" aria-label={t("Previous slide")} onClick={() => showSlide(activeIndex - 1)}><ChevronLeft size={22} /></button>
      <button className="hero-arrow hero-arrow-next" type="button" aria-label={t("Next slide")} onClick={() => showSlide(activeIndex + 1)}><ChevronRight size={22} /></button>
      <div className="hero-dots" aria-label={t("Choose a featured slide")}>
        {slides.map((slide, index) => <button className={index === currentIndex ? "hero-dot is-active" : "hero-dot"} type="button" key={slide.id} aria-label={t("Show slide {number}", { number: index + 1 })} aria-current={index === currentIndex ? "true" : undefined} onClick={() => showSlide(index)} />)}
      </div>
      <span className="sr-only" aria-live="polite">{activeSlide.title ? t(activeSlide.title) : ""}</span>
    </>}
  </section>;
}
