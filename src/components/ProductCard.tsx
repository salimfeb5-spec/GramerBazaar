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

export function ProductCard({ product }: { product: Product }) {
  const { addItem, ready, available } = useCart();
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
      <Link className="product-card-link" href={href} aria-label={`View ${product.name}`}>
      <div className="product-image">
        <SafeImage src={imageUrl(product.image)} alt={product.name} fill sizes="(max-width: 600px) 48vw, (max-width: 900px) 45vw, 25vw" />
        {(product.badge || product.status === "SOLD") && <span className={`product-badge${product.status === "SOLD" ? " product-badge-sold" : ""}${product.badge === "Featured" ? " product-badge-featured" : ""}`}>{product.status === "SOLD" ? "SOLD" : product.badge}</span>}
        {product.vendorName && <span className="vendor-badge"><BadgeCheck size={12} aria-hidden="true" />Verified</span>}
        {product.promoBadge && product.status !== "SOLD" && <PromoBadge label={product.promoBadge} placement="card" />}
        {product.status === "SOLD" && <span className="product-sold-overlay">SOLD</span>}
      </div>
      <div className="product-info">
        <span className="product-category">{product.category}</span>
        <h3>{product.name}</h3>
        {product.vendorName && <span className="product-vendor"><VendorLogo name={product.vendorName} src={product.vendorLogo} size={24} /> Sold by <strong>{product.vendorName}</strong>{product.vendorReviewCount ? <span className="vendor-rating"><Star size={11} fill="currentColor" aria-hidden="true" />{product.vendorRating?.toFixed(1)}</span> : null}</span>}
        <div className="rating">{product.reviewCount ? <><Star size={12} fill="currentColor" /> {product.rating.toFixed(1)} <span>({product.reviewCount} reviews)</span></> : <span>No reviews yet</span>}{product.sold ? <span className="product-sold">· {product.sold} sold</span> : null}</div>
        <div className="product-bottom">
          <span className="product-price">{formatCurrency(variant ? variantUnitPrice(product.price, variant.priceAdjustment) : product.price)}</span>
        </div>
        {product.shippingIncluded === true && <div className="product-card-shipping"><ShippingIncludedBadge label="Free Shipping" /></div>}
      </div>
      </Link>
      <WishlistHeart productId={product.id} name={product.name} />
      <button
        className="add-cart"
        type="button"
        disabled={!inStock || !available || !ready}
        aria-label={inStock ? `Add ${product.name}${variant ? `, ${variantLabel(variantAttributes(variant))}` : ""} to cart` : `${product.name} is out of stock`}
        onClick={addToCart}
      >
        {inStock ? <><Plus size={17} aria-hidden="true" /><span>{added ? "Added" : "Add to Cart"}</span></> : <span>Out of Stock</span>}
      </button>
      {added && <span className="cart-add-toast" role="status" aria-live="polite">{product.name} added to cart</span>}
    </article>
  );
}
