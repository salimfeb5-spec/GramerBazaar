import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { protectMutation } from "@/lib/api-security";
import { deleteReviewMedia, InvalidReviewMediaError, uploadReviewMedia } from "@/lib/review-media";

const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(100).optional(),
  body: z.string().trim().min(10).max(2000)
});

export async function POST(request: Request, { params }: { params: Promise<{ productId: string }> }) {
  const blocked = await protectMutation(request, { key: "product-reviews", limit: 10, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const { productId } = await params;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to leave a review." }, { status: 401 });
  let input: unknown;
  let entries: FormDataEntryValue[] = [];
  if (request.headers.get("content-type")?.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: "Submit the review using the review form." }, { status: 400 });
    }
    input = { rating: Number(form.get("rating")), title: form.get("title") || "", body: form.get("body") };
    entries = form.getAll("media");
  } else {
    input = await request.json().catch(() => null);
  }
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return NextResponse.json({ error: "Choose a rating and write a review of at least 10 characters." }, { status: 400 });
  if (entries.some((entry) => !(entry instanceof File)) || entries.length > 4) return NextResponse.json({ error: "Upload up to four review files." }, { status: 400 });
  const files = entries.filter((entry): entry is File => entry instanceof File && entry.size > 0);
  if (files.reduce((total, file) => total + file.size, 0) > 4 * 1024 * 1024) return NextResponse.json({ error: "Review files must total no more than 4 MB." }, { status: 400 });
  const purchased = await prisma.orderItem.findFirst({
    where: {
      productId,
      order: {
        userId: session.user.id,
        paymentStatus: "PAID",
        status: { in: ["DELIVERED", "RETURN_WINDOW_ACTIVE", "PAYOUT_READY", "PAID_OUT", "COMPLETED"] }
      }
    },
    select: { id: true }
  });
  if (!purchased) return NextResponse.json({ error: "Only customers with a delivered order can review this product." }, { status: 403 });

  const uploaded: Awaited<ReturnType<typeof uploadReviewMedia>>[] = [];
  try {
    for (const file of files) uploaded.push(await uploadReviewMedia(file));
    const review = await prisma.review.create({
      data: { ...parsed.data, userId: session.user.id, productId, status: "PENDING", media: { create: uploaded } },
      select: { id: true }
    });
    return NextResponse.json({ review }, { status: 201 });
  } catch (error) {
    for (const media of uploaded) {
      try { await deleteReviewMedia(media); } catch (cleanupError) { console.error("Could not clean up review media.", { publicId: media.publicId, error: cleanupError }); }
    }
    if (error instanceof InvalidReviewMediaError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "You have already reviewed this product." }, { status: 409 });
    }
    console.error("Product review creation failed.", error);
    return NextResponse.json({ error: "We could not save your review or its media. Check the file types and try again." }, { status: 500 });
  }
}
