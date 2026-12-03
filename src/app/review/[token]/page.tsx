import type { Metadata } from "next";
import Link from "next/link";
import { ReviewRequestForm } from "@/components/ReviewRequestForm";
import { imageUrl } from "@/lib/catalog";
import { prisma } from "@/lib/prisma";
import { loadReviewRequest } from "@/lib/review-requests";
import { noIndexMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { ...noIndexMetadata, title: "Review your purchase | GramerBazaar" };

const messages = {
  INVALID: ["This review link is not valid.", "Check that you opened the whole link from the email."],
  EXPIRED: ["This review link has expired.", "Review links work for 30 days. You can still review products from your orders page."],
  USED: ["This review link was already used.", "Thank you — your review was received."]
} as const;

/** Review page opened from the review request email: customer, order and products come from the token. */
export default async function ReviewRequestPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const state = await loadReviewRequest(prisma, token);
  if (!state.ok) {
    const [title, detail] = messages[state.reason];
    return <main className="subpage rr-page"><h1>{title}</h1><p className="subpage-lead">{detail}</p><Link className="button-primary" href="/account">Go to my account</Link></main>;
  }
  return <main className="subpage rr-page">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Order {state.orderNumber}</span>
    <h1>How was your purchase{state.customerName ? `, ${state.customerName}` : ""}?</h1>
    <p className="subpage-lead">Rate {state.products.length > 1 ? "each product" : "your product"} and tell other shoppers what you think.</p>
    <ReviewRequestForm token={token} products={state.products.map((product) => ({ id: product.id, name: product.name, image: product.image ? imageUrl(product.image) : null, href: product.slug ? `/products/${product.slug}` : null, alreadyReviewed: product.alreadyReviewed }))} />
  </main>;
}
