import { NextResponse } from "next/server";
import { recordCronRejected, recordCronRun } from "@/lib/cron-health";
import { createMetaClient } from "@/lib/meta-client";
import { prisma } from "@/lib/prisma";
import { isAuthorizedCron, readMetaConfigOrNull } from "@/lib/social-admin-api";
import { runAutoPostSweep } from "@/lib/social-auto-post";
import { runSocialWorker } from "@/lib/social-worker";

export const maxDuration = 60;

/**
 * Social Auto Post queue + publisher (Facebook / Instagram via Meta, X via the X API).
 * Safe to call as often as every few minutes: a lease stops overlapping runs and each post is reserved
 * before publishing. Vercel Hobby runs it daily (vercel.json); for the 1-hour delay call it hourly
 * (Vercel Pro schedule, or an external scheduler with the CRON_SECRET bearer token).
 */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    await recordCronRejected("social");
    return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  }
  const startedAt = Date.now();
  try {
    const autoPost = await runAutoPostSweep(prisma);
    const config = readMetaConfigOrNull();
    const worker = await runSocialWorker(prisma, config ? createMetaClient(config) : null);
    await recordCronRun("social", startedAt);
    return NextResponse.json({ autoPost, worker, meta: config ? "CONFIGURED" : "NOT_CONFIGURED" });
  } catch (error) {
    console.error("Social worker failed.", error instanceof Error ? error.name : "unexpected error");
    await recordCronRun("social", startedAt, error);
    return NextResponse.json({ error: "Social worker failed." }, { status: 500 });
  }
}
