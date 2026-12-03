import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { createProductVideoUploadSignature } from "@/lib/product-media-storage";
import { prisma } from "@/lib/prisma";

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "vendor-video-signature", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "VENDOR") {
    return NextResponse.json({ error: "Only signed-in sellers can upload product videos." }, { status: 403 });
  }
  const vendor = await prisma.vendor.findUnique({
    where: { userId: session.user.id },
    select: { id: true, isApproved: true }
  });
  if (!vendor?.isApproved) {
    return NextResponse.json({ error: "Your seller profile must be approved before uploading product videos." }, { status: 403 });
  }

  try {
    return NextResponse.json(createProductVideoUploadSignature(vendor.id), {
      headers: { "Cache-Control": "private, no-store" }
    });
  } catch (error) {
    console.error("Product video upload signing is unavailable.", error);
    return NextResponse.json({ error: "Product video storage is not configured. Please contact support." }, { status: 503 });
  }
}
