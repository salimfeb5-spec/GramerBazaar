import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isOwnerRole } from "@/lib/admin-roles";
import { saveHomeVideo, youtubeVideoId } from "@/lib/home-settings";

const schema = z.object({ url: z.string().trim().max(500), enabled: z.boolean().optional() }).strict();

/**
 * Admin → Homepage management → "Homepage / Login Page Video URL" (Master Admin only).
 * Saved in SiteSetting (home.video.url); the login page shows it left of the form. Empty URL = no video.
 */
export async function PUT(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-home-video", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isOwnerRole(session.user.role)) return NextResponse.json({ error: "Only the Master Admin can change the login page video." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a YouTube URL." }, { status: 400 });
  const id = youtubeVideoId(parsed.data.url);
  if (parsed.data.url && !id) return NextResponse.json({ error: "That is not a YouTube video link. Paste a link like https://www.youtube.com/watch?v=… or https://youtu.be/…" }, { status: 400 });
  await saveHomeVideo({ url: parsed.data.url, enabled: Boolean(id) });
  return NextResponse.json({ saved: true, videoId: id, visible: Boolean(id) });
}
