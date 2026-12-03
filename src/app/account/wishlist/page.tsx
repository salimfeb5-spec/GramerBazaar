import Link from "next/link";
import { ProductCard } from "@/components/ProductCard";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { WishlistButton } from "@/components/WishlistButton";
import { productImageUrl } from "@/lib/media-urls";
import { variantAttributes } from "@/lib/product-variants";
import { productDescriptionText } from "@/lib/rich-text";
import { promoBadgeLabel } from "@/lib/promo-badge";

export default async function WishlistPage() {
  const session = await auth();
  if (!session?.user?.id) return <main className="subpage"><div className="empty-state">Sign in to see your wishlist.<p><Link className="button-primary" href="/login">Sign in</Link></p></div></main>;
  const saved = await prisma.wishlistItem.findMany({
    where: {
      userId: session.user.id,
      product: {
        isApproved: true,
        OR: [
          { status: "ACTIVE", isActive: true, stock: { gt: 0 } },
          { status: "SOLD", isActive: true }
        ]
      }
    },
    include: {
      product: {
        select: {
          id: true,
          name: true,
          description: true,
          price: true,
          image: true,
          stock: true,
          shippingIncluded: true,
          promoBadge: true,
          variants: true,
          status: true,
          productVariants: { select: { id: true, size: true, color: true, attributes: true, sku: true, priceAdjustment: true, stock: true }, orderBy: [{ size: "asc" }, { color: "asc" }] },
          category: { select: { name: true } },
          reviews: { where: { status: "APPROVED" }, select: { rating: true } }
        }
      }
    },
    orderBy: { createdAt: "desc" }
  });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Your account</span>
    <h1>Your wishlist</h1>
    <p className="subpage-lead">The finds you’ve saved for later.</p>
    {!saved.length ? <div className="empty-state">No saved finds yet. Explore the Bazaar and save a few favorites.<p><Link className="button-primary" href="/search">Explore the Bazaar</Link></p></div> :
      <div className="product-grid" style={{ marginTop: 24 }}>{saved.map(({ product }) => <article key={product.id} className="portal-card">
        <ProductCard product={{
        id: product.id,
        name: product.name,
        description: productDescriptionText(product.description),
        category: product.category.name,
        price: Number(product.price),
        rating: product.reviews.length ? product.reviews.reduce((sum, review) => sum + review.rating, 0) / product.reviews.length : 0,
        reviewCount: product.reviews.length,
        image: productImageUrl(product.id, product.image),
        stock: product.stock,
        shippingIncluded: product.shippingIncluded,
        promoBadge: promoBadgeLabel(product.promoBadge),
        variants: product.variants,
        variantInventory: product.productVariants.map((variant) => ({
          ...variant,
          attributes: variantAttributes(variant),
          priceAdjustment: variant.priceAdjustment === null ? null : Number(variant.priceAdjustment)
        })),
        status: product.status
        }} />
        <WishlistButton productId={product.id} initialSaved signedIn />
      </article>)}</div>}
  </main>;
}
