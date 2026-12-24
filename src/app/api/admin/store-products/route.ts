import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { protectMutation } from "@/lib/api-security";
import { isAdminRole, isOwnerRole } from "@/lib/admin-roles";
import { createProductFromForm } from "@/lib/product-create";

/**
 * Admin → Add Product: creates a product in any existing (approved) store chosen from a dropdown.
 * Master Admin: published straight away (no extra approval). Sub-Admin: saved PENDING (existing approval rules).
 * Never signs in as the vendor; every creation is recorded in the product audit log.
 */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-store-products", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Upload product details using the product form." }, { status: 400 });
  }
  if (formData.has("sku")) return NextResponse.json({ error: "SKU is generated automatically." }, { status: 400 });
  const vendorId = String(formData.get("vendorId") ?? "").trim();
  if (!vendorId) return NextResponse.json({ error: "Choose the store for this product." }, { status: 400 });
  const publish = isOwnerRole(session.user.role);
  const actor = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true, name: true, email: true } });
  return createProductFromForm(formData, {
    findVendor: () => prisma.vendor.findFirst({ where: { id: vendorId, isApproved: true } }),
    missingVendorError: "Choose an existing, approved store.",
    missingVendorStatus: 400,
    missingAddressError: (missing, vendor) => `The store "${vendor.name}" has no complete shipping address, so delivery cost cannot be calculated. Missing: ${missing.join(", ")}. Add it in Admin → Stores → ${vendor.name} → Manage store → Store details, or tick "Shipping Cost Included" and save again.`,
    publish,
    allowVideo: false,
    allowSubcategory: true,
    afterCreate: async (tx, product, vendor) => {
      await tx.productModerationAudit.create({
        data: { id: randomUUID(), productId: product.id, productName: product.name, vendorId: vendor.id, vendorName: vendor.name, action: "ADMIN_CREATE", fromStatus: "DRAFT", toStatus: publish ? "ACTIVE" : "DRAFT", reason: publish ? "Added and published by the Master Admin" : "Added by a Sub-Admin (waiting for approval)", adminId: session.user.id, adminName: actor?.name ?? actor?.email ?? "Admin" }
      });
    }
  });
}
