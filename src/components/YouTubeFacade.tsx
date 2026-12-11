"use client";
/* eslint-disable @next/next/no-img-element -- YouTube's own thumbnail, lazy-loaded */

import { useState } from "react";

/**
 * Lightweight YouTube player: shows only the video thumbnail (one small lazy image) until the visitor
 * taps play, then loads the YouTube player. Nothing from YouTube runs on page load, so the login page
 * stays fast on mobile.
 */
export function YouTubeFacade({ videoId, title, playLabel, hd = false }: { videoId: string; title: string; playLabel: string; /** Large players: sharper thumbnail (falls back when YouTube has none). */ hd?: boolean }) {
  const [playing, setPlaying] = useState(false);
  const [thumb, setThumb] = useState(hd ? "maxresdefault" : "hqdefault");
  if (playing) {
    return <iframe src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`} title={title} allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen />;
  }
  return <button type="button" className="yt-facade" onClick={() => setPlaying(true)} aria-label={`${playLabel}: ${title}`}>
    <img src={`https://i.ytimg.com/vi/${videoId}/${thumb}.jpg`} alt="" loading={hd ? "eager" : "lazy"} decoding="async" width={hd ? 1280 : 480} height={hd ? 720 : 360} onLoad={(event) => { if (thumb === "maxresdefault" && event.currentTarget.naturalWidth <= 120) setThumb("hqdefault"); }} onError={() => setThumb("hqdefault")} />
    <span className="yt-facade-play" aria-hidden="true"><svg viewBox="0 0 68 48" width="68" height="48"><path d="M66.5 7.7a8.5 8.5 0 0 0-6-6C55.2.3 34 .3 34 .3s-21.2 0-26.5 1.4a8.5 8.5 0 0 0-6 6C.1 13 .1 24 .1 24s0 11 1.4 16.3a8.5 8.5 0 0 0 6 6C12.8 47.7 34 47.7 34 47.7s21.2 0 26.5-1.4a8.5 8.5 0 0 0 6-6C67.9 35 67.9 24 67.9 24s0-11-1.4-16.3z" fill="#e1251b" /><path d="M45 24 27 14v20z" fill="#fff" /></svg></span>
  </button>;
}
