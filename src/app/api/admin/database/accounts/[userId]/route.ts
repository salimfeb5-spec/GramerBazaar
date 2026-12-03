import { NextResponse } from "next/server";
import { z } from "zod";
import { accountProfile, applyAccountAction, editAccountProfile, profileEditSchema } from "@/lib/admin-accounts";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, requireAdminApi } from "@/lib/social-admin-api";

const actionSchema = z.object({
  action: z.enum(["disable", "enable", "restore", "soft_delete", "hard_delete"]),
  force: z.boolean().optional()
}).strict();

export async function GET(_request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { response } = await requireAdminApi();
  if (response) return response;
  const profile = await accountProfile(prisma, (await params).userId);
  if (!profile) return NextResponse.json({ error: "Account not found." }, { status: 404 });
  return NextResponse.json(profile, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { session, response } = await guardAdminMutation(request, "admin-database-edit", 60);
  if (response) return response;
  const parsed = profileEditSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid profile fields." }, { status: 400 });
  const result = await editAccountProfile(prisma, session.user.id, (await params).userId, parsed.data);
  return result.ok ? NextResponse.json(result) : NextResponse.json(result, { status: result.status });
}

export async function POST(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { session, response } = await guardAdminMutation(request, "admin-database-action", 60);
  if (response) return response;
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide a valid action." }, { status: 400 });
  const result = await applyAccountAction(prisma, { actorId: session.user.id, targetId: (await params).userId, ...parsed.data });
  return result.ok ? NextResponse.json(result) : NextResponse.json(result, { status: result.status });
}
