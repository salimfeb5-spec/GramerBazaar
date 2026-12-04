"use client";

import { trackEvent } from "@/lib/analytics-client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import type { Product } from "@/lib/catalog";
import { isShippingTier, type ShippingTier } from "@/lib/delivery-options";

/** shippingTier: chosen delivery option for products with international delivery options. */
export type CartItem = { product: Product; quantity: number; variant?: string; shippingTier?: ShippingTier };
type CartContextValue = {
  items: CartItem[];
  count: number;
  ready: boolean;
  available: boolean;
  error: string;
  addItem: (product: Product, quantity?: number, variant?: string, shippingTier?: ShippingTier) => void;
  /** Delivery option for every line of a product. */
  setShippingTier: (productId: string, shippingTier: ShippingTier) => void;
  updateQuantity: (productId: string, quantity: number, variant?: string) => void;
  removeItem: (productId: string, variant?: string) => void;
  clearCart: () => Promise<boolean>;
};
type CartState = { scope: string | null; items: CartItem[]; ready: boolean };

const CartContext = createContext<CartContextValue | null>(null);
const GUEST_STORAGE_KEY = "gramerbazaar-cart:guest";
const LEGACY_STORAGE_KEY = "gramerbazaar-cart";
const CHANGE_EVENT = "gramerbazaar-cart-change";
const EMPTY_CART: CartItem[] = [];

function isCartItem(value: unknown): value is CartItem {
  if (typeof value !== "object" || value === null || !("product" in value) || !("quantity" in value)) return false;
  const { product, quantity } = value;
  return typeof quantity === "number" && Number.isInteger(quantity) && quantity > 0 && quantity <= 20 &&
    typeof product === "object" && product !== null &&
    "id" in product && typeof product.id === "string" &&
    "name" in product && typeof product.name === "string" &&
    "description" in product && typeof product.description === "string" &&
    "category" in product && typeof product.category === "string" &&
    "price" in product && typeof product.price === "number" &&
    "rating" in product && typeof product.rating === "number" &&
    "reviewCount" in product && typeof product.reviewCount === "number" &&
    "image" in product && typeof product.image === "string" &&
    (!("variant" in value) || typeof value.variant === "string") &&
    (!("shippingTier" in value) || value.shippingTier === undefined || isShippingTier(value.shippingTier));
}

function readGuestCart(): CartItem[] {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    const stored = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!stored) return EMPTY_CART;
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter(isCartItem) : EMPTY_CART;
  } catch (error) {
    console.error("Could not restore the guest cart.", error);
    return EMPTY_CART;
  }
}

function writeGuestCart(items: CartItem[]) {
  try {
    if (items.length) localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(items));
    else localStorage.removeItem(GUEST_STORAGE_KEY);
  } catch (error) {
    console.error("Could not save the guest cart in this browser.", error);
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function parseCartResponse(body: unknown): CartItem[] {
  if (typeof body !== "object" || body === null || !("items" in body) || !Array.isArray(body.items) || !body.items.every(isCartItem)) {
    throw new Error("The cart service returned invalid data.");
  }
  return body.items;
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession();
  const scope = status === "loading"
    ? null
    : session?.user?.role === "CUSTOMER" && session.user.id
      ? `customer:${session.user.id}`
      : session?.user
        ? "blocked"
        : "guest";
  const [cartState, setCartState] = useState<CartState>({ scope: null, items: EMPTY_CART, ready: false });
  const [errorState, setErrorState] = useState<{ scope: string | null; message: string }>({ scope: null, message: "" });
  const activeScope = useRef<string | null>(scope);
  const serverItems = useRef<CartItem[]>(EMPTY_CART);
  const syncQueue = useRef<Promise<void>>(Promise.resolve());
  const syncVersion = useRef(0);
  useEffect(() => {
    let cancelled = false;
    activeScope.current = scope;
    if (scope === null) {
      return () => { cancelled = true; };
    }
    if (scope === "blocked") {
      return () => { cancelled = true; };
    }
    if (scope === "guest") {
      void Promise.resolve().then(() => {
        if (!cancelled) {
          setCartState({ scope, items: readGuestCart(), ready: true });
          setErrorState({ scope, message: "" });
        }
      });
      return () => { cancelled = true; };
    }

    serverItems.current = EMPTY_CART;
    void fetch("/api/cart", { cache: "no-store" })
      .then(async (response) => {
        const body: unknown = await response.json();
        if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "We could not load your saved cart.");
        return parseCartResponse(body);
      })
      .then((items) => {
        if (cancelled || activeScope.current !== scope) return;
        serverItems.current = items;
        setCartState({ scope, items, ready: true });
        setErrorState({ scope, message: "" });
      })
      .catch((caught: unknown) => {
        if (cancelled || activeScope.current !== scope) return;
        console.error("Could not load the customer cart.", caught);
        setCartState({ scope, items: EMPTY_CART, ready: true });
        setErrorState({ scope, message: caught instanceof Error ? caught.message : "We could not load your saved cart." });
      });
    return () => { cancelled = true; };
  }, [scope]);

  useEffect(() => {
    if (scope !== "guest") return;
    function onStorageChange() {
      setCartState((current) => current.scope === "guest" ? { ...current, items: readGuestCart() } : current);
    }
    window.addEventListener("storage", onStorageChange);
    window.addEventListener(CHANGE_EVENT, onStorageChange);
    return () => {
      window.removeEventListener("storage", onStorageChange);
      window.removeEventListener(CHANGE_EVENT, onStorageChange);
    };
  }, [scope]);

  const persistCustomerCart = useCallback(async (customerScope: string, items: CartItem[], clear = false) => {
    const userVersion = ++syncVersion.current;
    let succeeded = false;
    const request = syncQueue.current.then(async () => {
      if (activeScope.current !== customerScope) return;
      try {
        const response = await fetch("/api/cart", {
          method: clear ? "DELETE" : "PUT",
          headers: clear ? undefined : { "Content-Type": "application/json" },
          body: clear ? undefined : JSON.stringify({
            items: items.map(({ product, quantity, variant, shippingTier }) => ({
              productId: product.id,
              quantity,
              ...(variant ? { variant } : {}),
              ...(shippingTier ? { shippingTier } : {})
            }))
          })
        });
        const body: unknown = await response.json();
        if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "We could not save your cart.");
        const savedItems = clear ? EMPTY_CART : parseCartResponse(body);
        if (activeScope.current === customerScope) {
          serverItems.current = savedItems;
          if (syncVersion.current === userVersion) setCartState({ scope: customerScope, items: savedItems, ready: true });
          setErrorState({ scope: customerScope, message: "" });
          succeeded = true;
        }
      } catch (caught) {
        console.error("Could not save the customer cart.", caught);
        if (activeScope.current === customerScope && syncVersion.current === userVersion) {
          setCartState({ scope: customerScope, items: serverItems.current, ready: true });
          setErrorState({ scope: customerScope, message: caught instanceof Error ? caught.message : "We could not save your cart." });
        }
      }
    });
    syncQueue.current = request;
    await request;
    return succeeded;
  }, []);

  const items = cartState.scope === scope ? cartState.items : EMPTY_CART;
  const ready = scope === "blocked" || (cartState.scope === scope && cartState.ready);
  const available = scope === "guest" || Boolean(scope?.startsWith("customer:"));
  const error = errorState.scope === scope ? errorState.message : "";

  const saveItems = useCallback((nextItems: CartItem[]) => {
    if (scope === null || scope === "blocked" || !ready) return;
    setErrorState({ scope, message: "" });
    setCartState({ scope, items: nextItems, ready: true });
    if (scope === "guest") writeGuestCart(nextItems);
    else void persistCustomerCart(scope, nextItems);
  }, [persistCustomerCart, ready, scope]);

  const addItem = useCallback((product: Product, quantity = 1, variant?: string, shippingTier?: ShippingTier) => {
    if (!ready || scope === null || scope === "blocked") return;
    const current = cartState.scope === scope ? cartState.items : EMPTY_CART;
    const existing = current.find((item) => item.product.id === product.id && item.variant === variant);
    void trackEvent("ADD_TO_CART", { productId: product.id });
    const added = existing
      ? current.map((item) => item.product.id === product.id && item.variant === variant ? { ...item, quantity: Math.min(item.quantity + quantity, 20) } : item)
      : [...current, { product, quantity: Math.min(Math.max(quantity, 1), 20), ...(variant ? { variant } : {}) }];
    // One delivery option per product: the latest choice applies to all its lines.
    saveItems(shippingTier ? added.map((item) => item.product.id === product.id ? { ...item, shippingTier } : item) : added);
  }, [cartState, ready, saveItems, scope]);

  const setShippingTier = useCallback((productId: string, shippingTier: ShippingTier) => {
    if (!ready || scope === null || scope === "blocked") return;
    const current = cartState.scope === scope ? cartState.items : EMPTY_CART;
    saveItems(current.map((item) => item.product.id === productId ? { ...item, shippingTier } : item));
  }, [cartState, ready, saveItems, scope]);

  const updateQuantity = useCallback((productId: string, quantity: number, variant?: string) => {
    if (!ready || scope === null || scope === "blocked") return;
    const current = cartState.scope === scope ? cartState.items : EMPTY_CART;
    saveItems(quantity < 1
      ? current.filter((item) => item.product.id !== productId || item.variant !== variant)
      : current.map((item) => item.product.id === productId && item.variant === variant ? { ...item, quantity: Math.min(quantity, 20) } : item));
  }, [cartState, ready, saveItems, scope]);

  const removeItem = useCallback((productId: string, variant?: string) => {
    if (!ready || scope === null || scope === "blocked") return;
    const current = cartState.scope === scope ? cartState.items : EMPTY_CART;
    saveItems(current.filter((item) => item.product.id !== productId || item.variant !== variant));
  }, [cartState, ready, saveItems, scope]);

  const clearCart = useCallback(async () => {
    if (scope === null) return false;
    if (scope === "blocked") return true;
    setErrorState({ scope, message: "" });
    setCartState({ scope, items: EMPTY_CART, ready: true });
    if (scope === "guest") {
      writeGuestCart(EMPTY_CART);
      return true;
    }
    return persistCustomerCart(scope, EMPTY_CART, true);
  }, [persistCustomerCart, scope]);

  const value = {
    items,
    count: items.reduce((total, item) => total + item.quantity, 0),
    ready,
    available,
    error,
    addItem,
    setShippingTier,
    updateQuantity,
    removeItem,
    clearCart
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error("useCart must be used within CartProvider");
  return context;
}
