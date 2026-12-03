"use client";

import { usePathname } from "next/navigation";
import { Sparkles } from "lucide-react";

/** Pages with forms where the floating button would cover fields or the pay button on phones. */
const HIDDEN_ON = ["/checkout", "/login", "/register", "/forgot-password", "/reset-password", "/order-status"];

export function Assistant() {
  const pathname = usePathname() ?? "";
  if (HIDDEN_ON.some((path) => pathname === path || pathname.startsWith(`${path}/`))) return null;
  return (
    <button
      className="floating-assistant"
      onClick={() => window.dispatchEvent(new Event("gramerbazaar:open-ai-search"))}
      aria-label="Ask GramerBazaar AI using the main search"
    ><Sparkles size={16} /> Ask GramerBazaar AI</button>
  );
}
