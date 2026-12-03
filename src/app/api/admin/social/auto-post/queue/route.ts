import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation } from "@/lib/social-admin-api";
import { queueAutoPostsForProduct } from "@/lib/social-auto-post";

const schema = z.object({ productId: z.string().min(1).max(100) }).strict();

/** "Admin selected": queue one approved product on every enabled platform now (once per platform, ever). */
export async function POST(request: Request) {
  const { session, response } = await guardAdminMutation(request, "admin-social-auto-post-queue", 120);
  if (response) return response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a product." }, { status: 400 });
  try {
    const result = await queueAutoPostsForProduct(prisma, parsed.data.productId, { reason: "SELECTED", actorId: session.user.id });
    if (result.error && !result.outcomes.length) return NextResponse.json({ error: result.error }, { status: 409 });
    return NextResponse.json(result);
  } catch (error) {
    console.error("Manual social auto post failed.", error instanceof Error ? error.message : "unexpected error");
    return NextResponse.json({ error: "Could not queue this product." }, { status: 500 });
  }
}
