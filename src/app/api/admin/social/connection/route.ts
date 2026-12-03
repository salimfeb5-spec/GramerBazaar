import { NextResponse } from "next/server";
import { createMetaClient } from "@/lib/meta-client";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, readMetaConfigOrNull } from "@/lib/social-admin-api";
import { disconnectMeta } from "@/lib/social-connection";

export async function DELETE(request: Request) {
  const { response } = await guardAdminMutation(request, "admin-social-disconnect", 10);
  if (response) return response;
  try {
    const config = readMetaConfigOrNull();
    const result = await disconnectMeta(prisma, config ? createMetaClient(config) : null);
    return NextResponse.json(result);
  } catch (error) {
    console.error("Meta disconnect failed.", error instanceof Error ? error.name : "unexpected error");
    return NextResponse.json({ error: "Could not disconnect Meta." }, { status: 500 });
  }
}
