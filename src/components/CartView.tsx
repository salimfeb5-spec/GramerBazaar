"use client";

import { SafeImage } from "@/components/SafeImage";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Trash2 } from "lucide-react";
import { useCart } from "@/components/CartProvider";
import { selectedDeliveryOption, TIER_INFO, isShippingTier } from "@/lib/delivery-options";
import { imageUrl } from "@/lib/catalog";
import { formatCurrency } from "@/lib/currency";
import { CartLoadingSkeleton } from "@/components/LoadingSkeleton";
import { variantAttributes, variantLabel, variantUnitPrice } from "@/lib/product-variants";
import { PAYPAL_UNAVAILABLE_MESSAGE, usePayPalAvailability } from "@/components/usePayPalAvailability";
import { useI18n } from "@/components/I18nProvider";

export function CartView({ paypalEnabled = false, cardEnabled = true }: { paypalEnabled?: boolean; cardEnabled?: boolean }) {
  const { t } = useI18n();
  const { items, updateQuantity, removeItem, setShippingTier, ready, error } = useCart();
  // PayPal / Venmo / Pay Later only when every vendor in the bag has a verified PayPal account.
  const paypalAvailability = usePayPalAvailability(paypalEnabled ? items.map((item) => item.product.id) : []);
  const paypalSupported = paypalEnabled && paypalAvailability.status === "ready" && paypalAvailability.paypal;
  const paypalUnsupportedIds = new Set(paypalAvailability.status === "ready" ? paypalAvailability.unsupportedProductIds : []);
  const methods = [...(cardEnabled ? ["Card", "Apple Pay", "Google Pay"] : []), ...(paypalSupported ? ["PayPal", "Venmo", "Pay Later"] : [])];
  const subtotal = items.reduce((sum, item) => {
    const option = item.product.variantInventory?.find((variant) => variant.id === item.variant);
    return sum + variantUnitPrice(item.product.price, option?.priceAdjustment) * item.quantity;
  }, 0);
  // International delivery: the selected option's fee per item (same rule as checkout).
  const deliveryTotal = items.reduce((sum, item) => sum + (selectedDeliveryOption(item.product.deliveryOptions ?? [], item.shippingTier)?.feeBdt ?? 0) * item.quantity, 0);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Your good finds")}</span>
    <h1>{t("Shopping bag")}</h1>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {!ready ? <CartLoadingSkeleton /> : !items.length ? <div className="empty-state" style={{ marginTop: 25 }}>{t("Your bag is waiting for something lovely.")}<p><Link className="button-primary" href="/search">{t("Explore the Bazaar")}{" "}<ArrowRight size={14} /></Link></p></div> :
      <div className="cart-layout">
        <section className="cart-list">
          {items.map(({ product, quantity, variant, shippingTier }) => {
            const deliveryOptions = product.deliveryOptions ?? [];
            const delivery = selectedDeliveryOption(deliveryOptions, shippingTier);
            const selectedVariant = product.variantInventory?.find((option) => option.id === variant);
            const selectedOptionLabel = selectedVariant ? variantLabel(variantAttributes(selectedVariant)) : variant;
            const unitPrice = variantUnitPrice(product.price, selectedVariant?.priceAdjustment);
            return <div className="cart-row" key={`${product.id}-${variant ?? ""}`}>
            <SafeImage src={imageUrl(product.image, 180)} alt={product.name} width={76} height={74} />
            <div className="cart-row-main"><strong>{product.name}</strong><span>{selectedOptionLabel ? `${selectedOptionLabel} · ` : ""}{product.category} · {t.money(unitPrice)}</span>{product.dimensions && <span className="item-dimensions">{t("Product size")}: {t.digits(product.dimensions)}</span>}{product.shippingIncluded && <span style={{ color: "var(--success-color)", fontSize: "0.875rem", marginTop: "0.25rem" }}>{t("✓ Free Delivery Across Bangladesh")}</span>}{paypalEnabled && paypalUnsupportedIds.has(product.id) && <span style={{ color: "#6b7280", fontSize: "0.8rem" }}>{t("Seller does not accept PayPal")}</span>}</div>
            {delivery && <div className="cart-delivery">
              <label htmlFor={`cart-delivery-${product.id}-${variant ?? ""}`}>{t("Delivery option")}</label>
              <select id={`cart-delivery-${product.id}-${variant ?? ""}`} value={delivery.tier} onChange={(event) => { if (isShippingTier(event.target.value)) setShippingTier(product.id, event.target.value); }}>
                {deliveryOptions.map((option) => <option key={option.tier} value={option.tier}>{`${TIER_INFO[option.tier].icon} ${t(TIER_INFO[option.tier].label)} (${t.digits(option.deliveryDaysMin)}–${t.digits(option.deliveryDaysMax)} ${t("days")}) · ${t.money(option.feeBdt)}`}</option>)}
              </select>
            </div>}
            <div className="quantity-control"><button aria-label={`Decrease ${product.name} quantity`} onClick={() => updateQuantity(product.id, quantity - 1, variant)}>−</button><span>{t.num(quantity)}</span><button aria-label={`Increase ${product.name} quantity`} onClick={() => updateQuantity(product.id, quantity + 1, variant)}>+</button></div>
            <button aria-label={`Remove ${product.name}`} onClick={() => removeItem(product.id, variant)} style={{ border: 0, background: "transparent", color: "#8a948d" }}><Trash2 size={16} /></button>
          </div>;
          })}
        </section>
        <aside className="summary-card">
          <h2>{t("Order summary")}</h2>
          <div className="summary-line"><span>{t("Subtotal")}</span><strong>{t.money(subtotal)}</strong></div>
          {deliveryTotal > 0 && <div className="summary-line"><span>{t("Delivery (selected options)")}</span><strong>{t.money(deliveryTotal)}</strong></div>}
          <div className="summary-line summary-total"><span>{t("Total")}</span><strong>{t.money(subtotal + deliveryTotal)}</strong></div>
          {items.some((item) => !item.product.deliveryOptions?.length && !item.product.shippingIncluded) && <p style={{ fontSize: "0.8rem", margin: "0.25rem 0" }}>{t("Local delivery charges are calculated at checkout.")}</p>}
          {methods.length > 0 && <p style={{ fontSize: "0.85rem", margin: "0.5rem 0" }}>{t("Pay with")}{" "}{methods.join(", ")}</p>}
          {paypalEnabled && paypalAvailability.status === "ready" && !paypalAvailability.paypal && <p className="notice" role="status" style={{ fontSize: "0.85rem" }}>{PAYPAL_UNAVAILABLE_MESSAGE}</p>}
          <Link className="button-primary" href="/checkout">{t("Continue to checkout")}{" "}<ArrowRight size={14} /></Link>
        </aside>
      </div>}
  </main>;
}
