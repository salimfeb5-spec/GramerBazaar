"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { useCart } from "@/components/CartProvider";
import type { Product } from "@/lib/catalog";
import { formatCurrency } from "@/lib/currency";
import { ShippingIncludedBadge } from "@/components/ShippingIncludedBadge";
import { variantAttributes, variantLabel, variantUnitPrice } from "@/lib/product-variants";
import type { ProductStatus } from "@/lib/product-status";
import { useI18n } from "@/components/I18nProvider";

export function ProductPurchase({ product, stock, status = "ACTIVE", shippingIncluded = true }: { product: Product; stock: number; status?: ProductStatus; shippingIncluded?: boolean }) {
  const { t } = useI18n();
  const { items, addItem, updateQuantity, ready, available, error } = useCart();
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
    if (buyNow && inCart) updateQuantity(product.id, quantity, variantId);
    else addItem(product, quantity, variantId);
    if (buyNow) {
      router.push("/checkout");
      return;
    }
    setAdded(true);
    window.setTimeout(() => setAdded(false), 2500);
  }

  return <div className="product-purchase">
    {!shippingIncluded && <p className="shipping-disclosure">{t("Shipping cost not included")}</p>}
    <h2 className="product-purchase-price">{t.money(selectedPrice)}</h2>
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
