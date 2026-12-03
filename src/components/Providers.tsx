"use client";

import { SessionProvider } from "next-auth/react";
import { CartProvider } from "@/components/CartProvider";
import { VisitorAnalytics } from "@/components/VisitorAnalytics";
import { PushOptIn } from "@/components/PushOptIn";
import { Suspense, useEffect } from "react";

export function Providers({ children }: { children: React.ReactNode }) {
  // Service worker for every visitor: offline page + installable app. Push still needs an opt-in.
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
  }, []);
  return (
    <SessionProvider>
      <CartProvider>{children}<Suspense fallback={null}><VisitorAnalytics /></Suspense><PushOptIn /></CartProvider>
    </SessionProvider>
  );
}
