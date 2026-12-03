"use client";

import { useEffect } from "react";
import { useCart } from "@/components/CartProvider";

export function ClearCartAfterOrder() {
  const { clearCart } = useCart();
  useEffect(() => {
    void clearCart();
  }, [clearCart]);
  return null;
}
