"use client";

import { PriceTag } from "@/components/PriceTag";
import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { useCart } from "@/components/CartProvider";
import type { Product } from "@/lib/catalog";
import { formatCurrency } from "@/lib/currency";
import { ShippingIncludedBadge } from "@/components/ShippingIncludedBadge";
import { variantAttributes, variantLabel, variantUnitPrice } from "@/lib/product-variants";
import type { ProductStatus } from "@/lib/product-status";
import { useI18n } from "@/components/I18nProvider";
import { defaultDeliveryOption, estimatedArrival, formatArrivalRange, TIER_INFO, type ShippingTier } from "@/lib/delivery-options";

const noSubscribe = () => () => undefined;

export function ProductPurchase({ product, stock, status = "ACTIVE", shippingIncluded = true }: { product: Product; stock: number; status?: ProductStatus; shippingIncluded?: boolean }) {
  const { t, locale } = useI18n();
  const { items, addItem, updateQuantity, setShippingTier, ready, available, error } = useCart();
  const deliveryOptions = product.deliveryOptions ?? [];
  const savedTier = items.find((item) => item.product.id === product.id && item.shippingTier)?.shippingTier;
  const [tier, setTier] = useState<ShippingTier | null>(() => savedTier ?? defaultDeliveryOption(deliveryOptions)?.tier ?? null);
  const delivery = deliveryOptions.find((option) => option.tier === tier) ?? defaultDeliveryOption(deliveryOptions);
  // Arrival dates depend on "today": browser-only (null while server rendering) so the HTML matches.
  const todayKey = useSyncExternalStore(noSubscribe, () => new Date().toISOString().slice(0, 10), () => null);
  const today = todayKey ? new Date(`${todayKey}T06:00:00Z`) : null;
  const router = useRouter();
  const [quantity, setQuantity] = useState(1);
  const initialOption = product.variantInventory?.find((option) => option.stock > 0) ?? product.variantInventory?.[0];
  const [selectedAttributes, setSelectedAttributes] = useState<Record<string, string>>(() => initialOption ? variantAttributes(initialOption) : {});
  const [legacyVariant, setLegacyVariant] = useState(product.variants?.[0] ?? "");
  const [added, setAdded] = useState(false);
  const hasInventoryVariants = Boolean(product.variantInventory?.length);
  const variantAxes = [...new Set((product.variantInventory ?? []).flatMap((option) => Object.keys(variantAttributes(option))))];
  const selectedVariant = product.variantInventory?.find((option) => {
    const attributes = variantAttributes(option);
    return variantAxes.every((axis) => attributes[axis] === selectedAttributes[axis]);
  });
  const hasVariants = hasInventoryVariants || Boolean(product.variants?.length);
  const maxQuantity = Math.min(hasInventoryVariants ? selectedVariant?.stock ?? 0 : stock, 20);
  const selectedPrice = variantUnitPrice(product.price, selectedVariant?.priceAdjustment);

  function addToBag(buyNow: boolean) {
    if (maxQuantity < 1 || (hasInventoryVariants && !selectedVariant) || (!hasInventoryVariants && hasVariants && !legacyVariant)) return;
    const variantId = selectedVariant?.id ?? (legacyVariant || undefined);
    const inCart = items.some((item) => item.product.id === product.id && item.variant === variantId);
    // Buy Now must set the quantity, not add on top of a line already in the cart.
    if (buyNow && inCart) {
      updateQuantity(product.id, quantity, variantId);
      if (delivery) setShippingTier(product.id, delivery.tier);
    } else addItem(product, quantity, variantId, delivery?.tier);
    if (buyNow) {
      router.push("/checkout");
      return;
    }
    setAdded(true);
    window.setTimeout(() => setAdded(false), 2500);
  }

  return <div className="product-purchase">
    {!shippingIncluded && !deliveryOptions.length && <p className="shipping-disclosure">{t("Shipping cost not included")}</p>}
    {deliveryOptions.length > 0 && <p className="product-price-label">{t("Product price")}</p>}
    <PriceTag variant="detail" price={product.price} compareAt={product.compareAt} adjustment={selectedPrice - product.price} />
    {deliveryOptions.length > 0 && delivery && <section className="delivery-options" aria-labelledby="delivery-options-heading">
      <p className="delivery-cost-line"><span>{t("Shipping cost")}</span> <strong>{t.money(delivery.feeBdt)}</strong> <small>{t("per item")}</small></p>
      <fieldset>
        <legend id="delivery-options-heading">{t("Delivery option")}</legend>
        {deliveryOptions.map((option) => {
          const info = TIER_INFO[option.tier];
          const id = `delivery-${option.tier.toLowerCase()}`;
          return <label key={option.tier} htmlFor={id} className={`delivery-option${option.tier === delivery.tier ? " is-selected" : ""}`}>
            <input type="radio" id={id} name="delivery-option" value={option.tier} checked={option.tier === delivery.tier}
              onChange={() => { setTier(option.tier); if (items.some((item) => item.product.id === product.id)) setShippingTier(product.id, option.tier); }} />
            <span className="delivery-option-icon" aria-hidden="true">{info.icon}</span>
            <span className="delivery-option-text">
              <strong>{t(info.label)}</strong>
              <small>{t.digits(option.deliveryDaysMin)}–{t.digits(option.deliveryDaysMax)}{" "}{t("days")}{option.carrier ? ` · ${option.carrier}` : ""}</small>
            </span>
            <span className="delivery-option-fee">{t.money(option.feeBdt)}</span>
          </label>;
        })}
      </fieldset>
      <p className="delivery-arrival"><span>{t("Estimated arrival")}</span> <strong>{today ? formatArrivalRange(estimatedArrival(delivery, today), locale === "bn" ? "bn" : "en") : "…"}</strong></p>
    </section>}
    {shippingIncluded === true && <div style={{ margin: "0.25rem 0 0.9rem" }}><ShippingIncludedBadge size="large" /></div>}
    {status === "SOLD" && <div className="notice product-sold-notice" role="status">{t("This product has sold and is no longer available to purchase.")}</div>}
    {status !== "SOLD" && <>
    {hasInventoryVariants && <>
      {variantAxes.map((axis) => {
        const values = [...new Set((product.variantInventory ?? []).map((option) => variantAttributes(option)[axis]).filter(Boolean))];
        return <div className="form-field" key={axis}><label htmlFor={`product-option-${axis}`}>{axis}</label><select id={`product-option-${axis}`} value={selectedAttributes[axis] ?? ""} onChange={(event) => { setSelectedAttributes((current) => ({ ...current, [axis]: event.target.value })); setQuantity(1); }}>{values.map((value) => <option value={value} key={value}>{value}</option>)}</select></div>;
      })}
      {!selectedVariant && <p className="form-error" role="status">{t("This product option combination is unavailable.")}</p>}
      {selectedVariant && <p aria-live="polite">{variantLabel(variantAttributes(selectedVariant))} · {t.num(selectedVariant.stock)}{" "}{t("available")}</p>}
    </>}
    {!hasInventoryVariants && product.variants?.length ? <div className="form-field"><label htmlFor="product-variant">{t("Product option")}</label><select id="product-variant" value={legacyVariant} onChange={(event) => setLegacyVariant(event.target.value)}>{product.variants.map((option) => <option value={option} key={option}>{option}</option>)}</select></div> : null}
    <div className="form-field"><label htmlFor="product-quantity">{t("Quantity")}</label><div className="quantity-control"><button type="button" aria-label={t("Decrease quantity")} disabled={quantity <= 1} onClick={() => setQuantity((value) => Math.max(1, value - 1))}>−</button><input id="product-quantity" aria-label={t("Quantity")} type="number" min="1" max={maxQuantity} value={quantity} disabled={!maxQuantity} onChange={(event) => setQuantity(Math.min(maxQuantity, Math.max(1, Number(event.target.value) || 1)))} /><button type="button" aria-label={t("Increase quantity")} disabled={quantity >= maxQuantity} onClick={() => setQuantity((value) => Math.min(maxQuantity, value + 1))}>+</button></div></div>
    <div className="product-purchase-actions">
      <button className="button-primary" disabled={!available || !ready || !maxQuantity || (hasInventoryVariants && !selectedVariant) || (!hasInventoryVariants && hasVariants && !legacyVariant)} onClick={() => addToBag(false)}>{maxQuantity < 1 ? t("Out of Stock") : <><Plus size={16} aria-hidden="true" />{" "}{t("Add to Cart")}</>}</button>
      <button className="button-light" disabled={!available || !ready || !maxQuantity || (hasInventoryVariants && !selectedVariant) || (!hasInventoryVariants && hasVariants && !legacyVariant)} onClick={() => addToBag(true)}>{t("Buy Now")}</button>
    </div>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {added && <p className="form-success" role="status">{t("Added to your bag.")}</p>}
    </>}
  </div>;
}
