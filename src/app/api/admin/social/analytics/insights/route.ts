import { NextResponse } from "next/server";
import { createMetaClient } from "@/lib/meta-client";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, readMetaConfigOrNull } from "@/lib/social-admin-api";
import { collectPostMetrics } from "@/lib/social-insights";

export const maxDuration = 60;

// Manual refresh; the scheduled cron does the same work.
export async function POST(request: Request) {
  const { response } = await guardAdminMutation(request, "admin-social-insights", 10);
  if (response) return response;
  const config = readMetaConfigOrNull();
  if (!config) return NextResponse.json({ error: "Meta is not configured." }, { status: 503 });
  try {
    return NextResponse.json(await collectPostMetrics(prisma, createMetaClient(config), { force: true }));
  } catch (error) {
    console.error("Social insights refresh failed.", error instanceof Error ? error.name : "unexpected error");
    return NextResponse.json({ error: "Insights could not be refreshed." }, { status: 500 });
  }
}
