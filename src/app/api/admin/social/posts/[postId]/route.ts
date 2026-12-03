import { NextResponse } from "next/server";
import { z } from "zod";
import { createMetaClient } from "@/lib/meta-client";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, readMetaConfigOrNull, requireAdminApi } from "@/lib/social-admin-api";
import { approvePost, cancelPost, listPostEvents, publishPost, rejectPost, schedulePost, submitPost, unschedulePost, type PostResult } from "@/lib/social-posts";

type Props = { params: Promise<{ postId: string }> };

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("submit") }),
  z.object({ action: z.literal("approve") }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("cancel") }),
  z.object({ action: z.literal("publish") }),
  z.object({ action: z.literal("retry"), confirmNotPosted: z.boolean().optional() }),
  z.object({ action: z.literal("schedule"), scheduledAt: z.string().datetime({ offset: true }) }),
  z.object({ action: z.literal("unschedule") })
]);

export async function GET(_request: Request, { params }: Props) {
  const { response } = await requireAdminApi();
  if (response) return response;
  return NextResponse.json({ events: await listPostEvents(prisma, (await params).postId) });
}

export async function POST(request: Request, { params }: Props) {
  const { session, response } = await guardAdminMutation(request, "admin-social-post-action", 60);
  if (response) return response;
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid action. Rejecting needs a reason." }, { status: 400 });
  const { postId } = await params;
  const actorId = session.user.id;
  const input = parsed.data;

  let result: PostResult;
  if (input.action === "submit") result = await submitPost(prisma, postId, actorId);
  else if (input.action === "approve") result = await approvePost(prisma, postId, actorId);
  else if (input.action === "reject") result = await rejectPost(prisma, postId, actorId, input.reason);
  else if (input.action === "cancel") result = await cancelPost(prisma, postId, actorId);
  else if (input.action === "schedule") result = await schedulePost(prisma, postId, actorId, new Date(input.scheduledAt));
  else if (input.action === "unschedule") result = await unschedulePost(prisma, postId, actorId);
  else {
    // Meta may be unconfigured while X is set up (and the reverse); publishPost reports what is missing per post.
    const config = readMetaConfigOrNull();
    result = await publishPost(prisma, config ? createMetaClient(config) : null, postId, actorId, { confirmNotPosted: input.action === "retry" && input.confirmNotPosted === true });
  }
  // A blocked or failed publish is a valid outcome the UI must show, so it returns the post status instead of a server error.
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
