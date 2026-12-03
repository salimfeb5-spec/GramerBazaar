import { NextResponse } from "next/server";
import { createMetaClient } from "@/lib/meta-client";
import { prisma } from "@/lib/prisma";
import { isAuthorizedCron, readMetaConfigOrNull } from "@/lib/social-admin-api";
import { collectPostMetrics } from "@/lib/social-insights";

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  const config = readMetaConfigOrNull();
  if (!config) return NextResponse.json({ status: "NOT_CONFIGURED" });
  try {
    return NextResponse.json(await collectPostMetrics(prisma, createMetaClient(config)));
  } catch (error) {
    console.error("Social insights collection failed.", error instanceof Error ? error.name : "unexpected error");
    return NextResponse.json({ error: "Social insights collection failed." }, { status: 500 });
  }
}
