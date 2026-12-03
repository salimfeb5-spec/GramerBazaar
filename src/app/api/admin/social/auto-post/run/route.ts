import { NextResponse } from "next/server";
import { createMetaClient } from "@/lib/meta-client";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, readMetaConfigOrNull } from "@/lib/social-admin-api";
import { runAutoPostSweep } from "@/lib/social-auto-post";
import { runSocialWorker } from "@/lib/social-worker";

export const maxDuration = 60;

/** "Run now": the same work as /api/cron/social (queue matching products, publish due posts). */
export async function POST(request: Request) {
  const { response } = await guardAdminMutation(request, "admin-social-auto-post-run", 20);
  if (response) return response;
  try {
    const autoPost = await runAutoPostSweep(prisma);
    const config = readMetaConfigOrNull();
    const worker = await runSocialWorker(prisma, config ? createMetaClient(config) : null);
    return NextResponse.json({ autoPost, worker });
  } catch (error) {
    console.error("Manual social run failed.", error instanceof Error ? error.message : "unexpected error");
    return NextResponse.json({ error: "The social run failed. Check the logs." }, { status: 500 });
  }
}
