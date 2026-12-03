"use client";

import Image from "next/image";
import { useState } from "react";

export function VendorLogo({ name, src, size = 48 }: { name: string; src?: string | null; size?: number }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return <span className="vendor-logo" aria-hidden="true" style={{ width: size, height: size, minWidth: size, overflow: "hidden" }}>
    {src && failedSrc !== src
      ? <Image src={src} alt="" width={size} height={size} unoptimized style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={() => setFailedSrc(src)} />
      : name.trim().charAt(0).toUpperCase()}
  </span>;
}
