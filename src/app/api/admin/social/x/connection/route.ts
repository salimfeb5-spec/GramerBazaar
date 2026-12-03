import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation } from "@/lib/social-admin-api";
import { disconnectX } from "@/lib/social-x-connection";
import { createXClient, readXConfig } from "@/lib/x-client";

export async function DELETE(request: Request) {
  const { response } = await guardAdminMutation(request, "admin-social-x-disconnect", 10);
  if (response) return response;
  try {
    const config = readXConfig();
    return NextResponse.json(await disconnectX(prisma, config ? createXClient(config) : null));
  } catch (error) {
    console.error("X disconnect failed.", error instanceof Error ? error.name : "unexpected error");
    return NextResponse.json({ error: "Could not disconnect X." }, { status: 500 });
  }
}
