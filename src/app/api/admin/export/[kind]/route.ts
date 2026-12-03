import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdminApi } from "@/lib/social-admin-api";
import { toXlsx } from "@/lib/tabular-export";

const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const addressSelect = { select: { addressLine: true, addressLine2: true, city: true, state: true, postalCode: true, country: true }, orderBy: [{ isDefault: "desc" as const }, { createdAt: "desc" as const }], take: 1 };

function joinAddress(parts: Array<string | null | undefined>) {
  return parts.filter(Boolean).join(", ");
}

function status(user: { isActive: boolean; deletedAt: Date | null }) {
  return user.deletedAt ? "Deleted" : user.isActive ? "Active" : "Disabled";
}

export async function GET(_request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { response } = await requireAdminApi();
  if (response) return response;
  const kind = (await params).kind;
  const headers = { "Content-Disposition": `attachment; filename="${kind}.xlsx"`, "Content-Type": xlsxType, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

  if (kind === "customers") {
    const users = await prisma.user.findMany({
      where: { role: "CUSTOMER" },
      select: { name: true, firstName: true, lastName: true, email: true, phone: true, role: true, isActive: true, deletedAt: true, createdAt: true, addresses: addressSelect },
      orderBy: { createdAt: "desc" }
    });
    const rows = users.map((user) => [
      user.name || [user.firstName, user.lastName].filter(Boolean).join(" "),
      user.email,
      user.phone,
      user.addresses[0] ? joinAddress([user.addresses[0].addressLine, user.addresses[0].addressLine2, user.addresses[0].city, user.addresses[0].state, user.addresses[0].postalCode, user.addresses[0].country]) : "",
      user.createdAt,
      status(user),
      user.role
    ]);
    return new NextResponse(new Uint8Array(toXlsx("Customers", ["Name", "Email", "Phone", "Address", "Join Date", "Status", "Role"], rows)), { headers });
  }

  if (kind === "vendors") {
    const vendors = await prisma.vendor.findMany({
      include: { user: { select: { name: true, firstName: true, lastName: true, email: true, phone: true, role: true, isActive: true, deletedAt: true, createdAt: true } } },
      orderBy: { createdAt: "desc" }
    });
    const rows = vendors.map((vendor) => [
      vendor.user.name || [vendor.user.firstName, vendor.user.lastName].filter(Boolean).join(" "),
      vendor.user.email,
      vendor.user.phone,
      joinAddress([vendor.addressLine, vendor.addressLine2, vendor.city, vendor.state, vendor.postalCode, vendor.country]),
      vendor.createdAt,
      status(vendor.user),
      vendor.user.role,
      vendor.name
    ]);
    return new NextResponse(new Uint8Array(toXlsx("Vendors", ["Name", "Email", "Phone", "Address", "Join Date", "Status", "Role", "Store Name"], rows)), { headers });
  }

  return NextResponse.json({ error: "Unknown export." }, { status: 404 });
}
