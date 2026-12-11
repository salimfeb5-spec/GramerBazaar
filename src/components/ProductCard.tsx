"use client";

import { SafeImage } from "@/components/SafeImage";
import { BadgeCheck, Plus, Star } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useCart } from "@/components/CartProvider";
import { imageUrl, productPath, type Product } from "@/lib/catalog";
import { formatCurrency } from "@/lib/currency";
import { WishlistHeart } from "@/components/WishlistHeart";
import { VendorLogo } from "@/components/VendorLogo";
import { ShippingIncludedBadge } from "@/components/ShippingIncludedBadge";
import { variantAttributes, variantLabel, variantUnitPrice } from "@/lib/product-variants";
import { PromoBadge } from "@/components/PromoBadge";
import { DiscountBadge, PriceTag } from "@/components/PriceTag";
import { useI18n } from "@/components/I18nProvider";
import { categoryNameLabel } from "@/lib/i18n/categories";

export function ProductCard({ product }: { product: Product }) {
  const { addItem, ready, available } = useCart();
  const { t, locale } = useI18n();
  const [added, setAdded] = useState(false);
  const href = productPath(product);
  const variant = product.variantInventory?.find((option) => option.stock > 0);
  const availableLegacyVariant = product.variants?.[0];
  const inStock = product.status !== "SOLD" &&
    (product.variantInventory?.length
      ? Boolean(variant)
      : (product.stock ?? 1) > 0);
  function addToCart() {
    if (!inStock || !ready || !available) return;
    addItem(product, 1, variant?.id ?? availableLegacyVariant);
    setAdded(true);
    window.setTimeout(() => setAdded(false), 2200);
  }

  return (
    <article className="product-card">
      <Link className="product-card-link" href={href} aria-label={t("View {name}", { name: product.name })}>
      <div className="product-image">
        <SafeImage src={imageUrl(product.image)} alt={product.name} fill sizes="(max-width: 600px) 48vw, (max-width: 900px) 45vw, 25vw" />
        {(product.badge || product.status === "SOLD") && <span className={`product-badge${product.status === "SOLD" ? " product-badge-sold" : ""}${product.badge === "Featured" ? " product-badge-featured" : ""}`}>{product.status === "SOLD" ? t("SOLD") : t(product.badge ?? "")}</span>}
        {product.vendorName && <span className="vendor-badge"><BadgeCheck size={12} aria-hidden="true" />{t("Verified")}</span>}
        {product.promoBadge && product.status !== "SOLD" && <PromoBadge label={product.promoBadge} placement="card" />}
        {product.status !== "SOLD" && <DiscountBadge price={product.price} compareAt={product.compareAt} />}
        {product.status === "SOLD" && <span className="product-sold-overlay">{t("SOLD")}</span>}
      </div>
      <div className="product-info">
        <span className="product-category">{categoryNameLabel(product.category, locale)}</span>
        <h3>{product.name}</h3>
        {product.vendorName && <span className="product-vendor"><VendorLogo name={product.vendorName} src={product.vendorLogo} size={24} /> {t("Sold by")} <strong>{product.vendorName}</strong>{product.vendorReviewCount ? <span className="vendor-rating"><Star size={11} fill="currentColor" aria-hidden="true" />{t.digits(product.vendorRating?.toFixed(1))}</span> : null}</span>}
        <div className="rating">{product.reviewCount ? <><Star size={12} fill="currentColor" /> {t.digits(product.rating.toFixed(1))} <span>({t("{count} reviews", { count: product.reviewCount })})</span></> : <span>{t("No reviews yet")}</span>}{product.sold ? <span className="product-sold">· {t("{count} sold", { count: product.sold })}</span> : null}</div>
        <div className="product-bottom">
          <PriceTag price={product.price} compareAt={product.compareAt} adjustment={variant ? variantUnitPrice(product.price, variant.priceAdjustment) - product.price : 0} />
        </div>
        {product.shippingIncluded === true && <div className="product-card-shipping"><ShippingIncludedBadge label={t("Free Shipping")} /></div>}
      </div>
      </Link>
      <WishlistHeart productId={product.id} name={product.name} />
      <button
        className="add-cart"
        type="button"
        disabled={!inStock || !available || !ready}
        aria-label={inStock ? t("Add {name} to cart", { name: `${product.name}${variant ? `, ${variantLabel(variantAttributes(variant))}` : ""}` }) : t("{name} is out of stock", { name: product.name })}
        onClick={addToCart}
      >
        {inStock ? <><Plus size={17} aria-hidden="true" /><span>{added ? t("Added") : t("Add to Cart")}</span></> : <span>{t("Out of Stock")}</span>}
      </button>
      {added && <span className="cart-add-toast" role="status" aria-live="polite">{t("{name} added to cart", { name: product.name })}</span>}
    </article>
  );
}
