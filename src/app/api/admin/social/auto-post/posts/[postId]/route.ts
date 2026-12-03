import { NextResponse } from "next/server";
import { z } from "zod";
import { createMetaClient } from "@/lib/meta-client";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, readMetaConfigOrNull } from "@/lib/social-admin-api";
import type { Prisma } from "@prisma/client";
import { buildSnapshot } from "@/lib/social-content";
import { evaluateSocialProduct } from "@/lib/social-drafts";
import { approvePost, cancelPost, publishPost, rejectPost, schedulePost, submitPost, type PostResult } from "@/lib/social-posts";

type Props = { params: Promise<{ postId: string }> };

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({ action: z.literal("publish") }),
  z.object({ action: z.literal("retry"), confirmNotPosted: z.boolean().optional() }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("cancel") })
]);

/**
 * Marketing queue actions for auto posts. "approve" (review ON) approves and schedules it for its planned
 * time (approval time + delay), or two minutes from now if that has passed. "publish" posts immediately.
 */
export async function POST(request: Request, { params }: Props) {
  const { session, response } = await guardAdminMutation(request, "admin-social-auto-post-action", 120);
  if (response) return response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid action. Rejecting needs a reason." }, { status: 400 });
  const { postId } = await params;
  const post = await prisma.socialPost.findUnique({ where: { id: postId }, select: { autoPost: true, status: true, snapshot: true, productId: true } });
  if (!post?.autoPost) return NextResponse.json({ error: "Auto post not found." }, { status: 404 });
  const actorId = session.user.id;
  const input = parsed.data;
  const meta = () => {
    const config = readMetaConfigOrNull();
    return config ? createMetaClient(config) : null;
  };

  let result: PostResult;
  if (input.action === "reject") result = await rejectPost(prisma, postId, actorId, input.reason);
  else if (input.action === "cancel") result = await cancelPost(prisma, postId, actorId);
  else if (input.action === "approve") {
    if (post.status === "DRAFT") {
      // Sent back for re-approval (e.g. the price changed). Auto captions contain no price, so the
      // snapshot is refreshed from the current product and the post goes through approval again.
      const current = await evaluateSocialProduct(prisma, post.productId ?? "");
      if (!current?.eligible) return NextResponse.json({ ok: false, error: current && !current.eligible ? current.reasons[0] ?? "The product is not eligible." : "Product not found." }, { status: 409 });
      const snapshot = (post.snapshot ?? {}) as Record<string, unknown>;
      const link = typeof snapshot.link === "string" ? snapshot.link : current.content.link;
      await prisma.socialPost.update({ where: { id: postId }, data: { snapshot: { ...snapshot, ...buildSnapshot(current.content, link, null) } as Prisma.InputJsonValue } });
      const submitted = await submitPost(prisma, postId, actorId);
      if (!submitted.ok) return NextResponse.json(submitted, { status: 409 });
    }
    result = await approvePost(prisma, postId, actorId);
    if (result.ok) {
      const snapshot = (post.snapshot ?? {}) as Record<string, unknown>;
      const planned = typeof snapshot.plannedAt === "string" ? new Date(snapshot.plannedAt) : new Date(0);
      const at = new Date(Math.max(planned.getTime(), Date.now() + 2 * 60_000));
      result = await schedulePost(prisma, postId, actorId, at);
    }
  } else {
    if (post.status === "DRAFT") return NextResponse.json({ ok: false, error: "Approve this post again first (the product changed after it was queued)." }, { status: 409 });
    if (post.status === "PENDING_APPROVAL") {
      const approved = await approvePost(prisma, postId, actorId);
      if (!approved.ok) return NextResponse.json(approved, { status: 409 });
    }
    result = await publishPost(prisma, meta(), postId, actorId, { confirmNotPosted: input.action === "retry" && input.confirmNotPosted === true });
  }
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
