import { NextResponse } from "next/server";
import { createMetaClient } from "@/lib/meta-client";
import { prisma } from "@/lib/prisma";
import { isAuthorizedCron, readMetaConfigOrNull } from "@/lib/social-admin-api";
import { runSocialHealthCheck } from "@/lib/social-connection";

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return NextResponse.json({ error: "Cron authorization failed." }, { status: 401 });
  const config = readMetaConfigOrNull();
  if (!config) return NextResponse.json({ status: "NOT_CONFIGURED" });
  try {
    return NextResponse.json(await runSocialHealthCheck(prisma, createMetaClient(config)));
  } catch (error) {
    console.error("Social health cron failed.", error instanceof Error ? error.name : "unexpected error");
    return NextResponse.json({ error: "Social health check failed." }, { status: 500 });
  }
}
