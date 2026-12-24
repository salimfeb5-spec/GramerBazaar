import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { protectMutation } from "@/lib/api-security";
import { createProductFromForm } from "@/lib/product-create";

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "vendor-products", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "VENDOR") return NextResponse.json({ error: "Only signed-in sellers can manage products." }, { status: 403 });
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch (error) {
    console.error("Vendor product form data could not be parsed.", error);
    return NextResponse.json({ error: "Upload product details using the product form." }, { status: 400 });
  }
  return createProductFromForm(formData, {
    findVendor: () => prisma.vendor.findUnique({ where: { userId: session.user.id } }),
    missingVendorError: "Complete your seller profile before adding products.",
    publish: false,
    allowVideo: true,
    allowSubcategory: false
  });
}
