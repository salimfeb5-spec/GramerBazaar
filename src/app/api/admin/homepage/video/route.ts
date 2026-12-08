import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { isAdminRole } from "@/lib/admin-roles";
import { saveHomeVideo, youtubeVideoId } from "@/lib/home-settings";

const schema = z.object({ url: z.string().trim().max(500), enabled: z.boolean() }).strict();

/** Admin → Homepage management → Home Page Settings: YouTube video below the login / register form. */
export async function PUT(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-home-video", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a YouTube URL." }, { status: 400 });
  const id = youtubeVideoId(parsed.data.url);
  if (parsed.data.url && !id) return NextResponse.json({ error: "That is not a YouTube video link. Paste a link like https://www.youtube.com/watch?v=… or https://youtu.be/…" }, { status: 400 });
  if (parsed.data.enabled && !id) return NextResponse.json({ error: "Add a YouTube URL before enabling the video." }, { status: 400 });
  await saveHomeVideo(parsed.data);
  return NextResponse.json({ saved: true, videoId: id, enabled: parsed.data.enabled });
}
