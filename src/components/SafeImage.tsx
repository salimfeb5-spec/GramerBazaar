"use client";

import Image, { type ImageProps } from "next/image";
import { useState } from "react";

export const fallbackImageSrc = "/assets/placeholder-product.svg";

// Optimize only what next/image is allowed to fetch; uploaded data and other hosts are served as-is.
function needsUnoptimized(src: string) {
  return src.startsWith("data:") || src.endsWith(".svg") || (/^https?:\/\//i.test(src) && !src.startsWith("https://images.unsplash.com/"));
}

export function SafeImage({ src, alt, unoptimized, onError, ...rest }: Omit<ImageProps, "src"> & { src?: string | null }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const requested = typeof src === "string" && src.trim() ? src : fallbackImageSrc;
  const current = failedSrc === requested ? fallbackImageSrc : requested;
  return <Image
    {...rest}
    src={current}
    alt={alt}
    unoptimized={unoptimized ?? needsUnoptimized(current)}
    onError={(event) => {
      setFailedSrc(requested);
      onError?.(event);
    }}
  />;
}
