import { AdminReviewActions } from "@/components/AdminReviewActions";
import { PortalNavigation } from "@/components/PortalNavigation";
import { ReviewMedia } from "@/components/ReviewMedia";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/portal-access";
import { reviewMediaUrl } from "@/lib/review-media";
import { getT } from "@/lib/i18n/server";

export default async function AdminReviewsPage() {
  const t = await getT();
  await requireAdmin();
  const reviews = await prisma.review.findMany({
    where: { OR: [{ status: "PENDING" }, { media: { some: {} } }] },
    include: { user: { select: { name: true, email: true } }, product: { select: { name: true } }, media: true },
    orderBy: { createdAt: "asc" }
  });
  return <main className="subpage">
    <h1>{t("Review approvals")}</h1>
    <PortalNavigation type="admin" />
    {!reviews.length && <p>{t("No reviews awaiting approval or with media.")}</p>}
    {reviews.map((review) => <article className="portal-card" key={review.id}>
      <h2>{review.product.name}</h2><p>{review.user.name ?? review.user.email} · {t.num(review.rating)}/5 · {t.status(review.status)} · {t.date(review.createdAt, { dateStyle: "short", timeStyle: "medium" })}</p>
      <h3>{review.title}</h3><p>{review.body}</p>
      <ReviewMedia media={review.media.map((item) => ({ id: item.id, mediaType: item.mediaType, url: reviewMediaUrl(item) }))} />
      <AdminReviewActions reviewId={review.id} mediaIds={review.media.map((item) => item.id)} pending={review.status === "PENDING"} />
    </article>)}
  </main>;
}
