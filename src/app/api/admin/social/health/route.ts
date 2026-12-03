import { NextResponse } from "next/server";
import { createMetaClient } from "@/lib/meta-client";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, readMetaConfigOrNull } from "@/lib/social-admin-api";
import { runSocialHealthCheck } from "@/lib/social-connection";

export async function POST(request: Request) {
  const { response } = await guardAdminMutation(request, "admin-social-health", 20);
  if (response) return response;
  const config = readMetaConfigOrNull();
  if (!config) return NextResponse.json({ error: "Meta is not configured." }, { status: 409 });
  try {
    return NextResponse.json(await runSocialHealthCheck(prisma, createMetaClient(config)));
  } catch (error) {
    console.error("Social health check failed.", error instanceof Error ? error.name : "unexpected error");
    return NextResponse.json({ error: "The health check failed." }, { status: 500 });
  }
}
