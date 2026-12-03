import { NextResponse } from "next/server";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { reviewSubmissionSchema, submitReviewRequest } from "@/lib/review-requests";

/** Submits the reviews from /review/<token>. The token is the proof of purchase; it works once. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const blocked = await protectMutation(request, { key: "review-request-submit", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = reviewSubmissionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a star rating (1–5) for at least one product." }, { status: 400 });
  try {
    const result = await submitReviewRequest(prisma, (await params).token, parsed.data);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    console.error("Review request submission failed.", error instanceof Error ? error.message : "unexpected error");
    return NextResponse.json({ error: "Your review could not be saved. Please try again." }, { status: 500 });
  }
}
