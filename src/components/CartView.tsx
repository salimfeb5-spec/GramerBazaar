"use client";

import { SafeImage } from "@/components/SafeImage";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Trash2 } from "lucide-react";
import { useCart } from "@/components/CartProvider";
import { imageUrl } from "@/lib/catalog";
import { formatCurrency } from "@/lib/currency";
import { CartLoadingSkeleton } from "@/components/LoadingSkeleton";
import { variantAttributes, variantLabel, variantUnitPrice } from "@/lib/product-variants";
import { PAYPAL_UNAVAILABLE_MESSAGE, usePayPalAvailability } from "@/components/usePayPalAvailability";

export function CartView({ paypalEnabled = false, cardEnabled = true }: { paypalEnabled?: boolean; cardEnabled?: boolean }) {
  const { items, updateQuantity, removeItem, ready, error } = useCart();
  // PayPal / Venmo / Pay Later only when every vendor in the bag has a verified PayPal account.
  const paypalAvailability = usePayPalAvailability(paypalEnabled ? items.map((item) => item.product.id) : []);
  const paypalSupported = paypalEnabled && paypalAvailability.status === "ready" && paypalAvailability.paypal;
  const paypalUnsupportedIds = new Set(paypalAvailability.status === "ready" ? paypalAvailability.unsupportedProductIds : []);
  const methods = [...(cardEnabled ? ["Card", "Apple Pay", "Google Pay"] : []), ...(paypalSupported ? ["PayPal", "Venmo", "Pay Later"] : [])];
  const subtotal = items.reduce((sum, item) => {
    const option = item.product.variantInventory?.find((variant) => variant.id === item.variant);
    return sum + variantUnitPrice(item.product.price, option?.priceAdjustment) * item.quantity;
  }, 0);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Your good finds</span>
    <h1>Shopping bag</h1>
    {error && <p role="alert" className="form-error">{error}</p>}
    {!ready ? <CartLoadingSkeleton /> : !items.length ? <div className="empty-state" style={{ marginTop: 25 }}>Your bag is waiting for something lovely.<p><Link className="button-primary" href="/search">Explore the Bazaar <ArrowRight size={14} /></Link></p></div> :
      <div className="cart-layout">
        <section className="cart-list">
          {items.map(({ product, quantity, variant }) => {
            const selectedVariant = product.variantInventory?.find((option) => option.id === variant);
            const selectedOptionLabel = selectedVariant ? variantLabel(variantAttributes(selectedVariant)) : variant;
            const unitPrice = variantUnitPrice(product.price, selectedVariant?.priceAdjustment);
            return <div className="cart-row" key={`${product.id}-${variant ?? ""}`}>
            <SafeImage src={imageUrl(product.image, 180)} alt={product.name} width={76} height={74} />
            <div className="cart-row-main"><strong>{product.name}</strong><span>{selectedOptionLabel ? `${selectedOptionLabel} · ` : ""}{product.category} · {formatCurrency(unitPrice)}</span>{product.shippingIncluded && <span style={{ color: "var(--success-color)", fontSize: "0.875rem", marginTop: "0.25rem" }}>✓ Free Delivery Across Bangladesh</span>}{paypalEnabled && paypalUnsupportedIds.has(product.id) && <span style={{ color: "#6b7280", fontSize: "0.8rem" }}>Seller does not accept PayPal</span>}</div>
            <div className="quantity-control"><button aria-label={`Decrease ${product.name} quantity`} onClick={() => updateQuantity(product.id, quantity - 1, variant)}>−</button><span>{quantity}</span><button aria-label={`Increase ${product.name} quantity`} onClick={() => updateQuantity(product.id, quantity + 1, variant)}>+</button></div>
            <button aria-label={`Remove ${product.name}`} onClick={() => removeItem(product.id, variant)} style={{ border: 0, background: "transparent", color: "#8a948d" }}><Trash2 size={16} /></button>
          </div>;
          })}
        </section>
        <aside className="summary-card">
          <h2>Order summary</h2>
          <div className="summary-line"><span>Subtotal</span><strong>{formatCurrency(subtotal)}</strong></div>
          <div className="summary-line summary-total"><span>Total</span><strong>{formatCurrency(subtotal)}</strong></div>
          {methods.length > 0 && <p style={{ fontSize: "0.85rem", margin: "0.5rem 0" }}>Pay with {methods.join(", ")}</p>}
          {paypalEnabled && paypalAvailability.status === "ready" && !paypalAvailability.paypal && <p className="notice" role="status" style={{ fontSize: "0.85rem" }}>{PAYPAL_UNAVAILABLE_MESSAGE}</p>}
          <Link className="button-primary" href="/checkout">Continue to checkout <ArrowRight size={14} /></Link>
        </aside>
      </div>}
  </main>;
}
