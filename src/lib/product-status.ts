/**
 * Product status: single source of truth.
 *
 * The values come from the Prisma `ProductStatus` enum (prisma/schema.prisma), which
 * mirrors the database. `PRODUCT_STATUSES` is a runtime copy of those values for zod
 * schemas and <select> options; the compile-time checks below fail the build if the
 * list and the Prisma enum ever drift apart, so a new database status can never be
 * silently missing from the app again.
 *
 * Only types are imported from @prisma/client, so this module is safe in client components.
 */
import type { ProductStatus as PrismaProductStatus } from "@prisma/client";

export type ProductStatus = PrismaProductStatus;

export const PRODUCT_STATUSES = ["ACTIVE", "SOLD", "DRAFT", "HIDDEN", "SUSPENDED"] as const satisfies readonly ProductStatus[];

// Every Prisma value must appear in PRODUCT_STATUSES (the `satisfies` above checks the reverse).
type MissingFromList = Exclude<ProductStatus, (typeof PRODUCT_STATUSES)[number]>;
const listIsComplete: [MissingFromList] extends [never] ? true : MissingFromList = true;
void listIsComplete;

/** Statuses a seller may set themselves. HIDDEN / SUSPENDED are admin moderation states. */
export const VENDOR_SETTABLE_PRODUCT_STATUSES = ["ACTIVE", "SOLD", "DRAFT"] as const satisfies readonly ProductStatus[];
export type VendorSettableProductStatus = (typeof VENDOR_SETTABLE_PRODUCT_STATUSES)[number];

/** Statuses shown to shoppers (product pages, search, feeds). Everything else is private. */
export const PUBLIC_PRODUCT_STATUSES = ["ACTIVE", "SOLD"] as const satisfies readonly ProductStatus[];

const MODERATED_PRODUCT_STATUSES = ["HIDDEN", "SUSPENDED"] as const satisfies readonly ProductStatus[];

export function isModeratedProductStatus(status: ProductStatus): status is (typeof MODERATED_PRODUCT_STATUSES)[number] {
  return (MODERATED_PRODUCT_STATUSES as readonly ProductStatus[]).includes(status);
}

export function isPublicProductStatus(status: ProductStatus): status is (typeof PUBLIC_PRODUCT_STATUSES)[number] {
  return (PUBLIC_PRODUCT_STATUSES as readonly ProductStatus[]).includes(status);
}

export const productStatusLabels: Record<ProductStatus, string> = {
  ACTIVE: "Active",
  SOLD: "Sold",
  DRAFT: "Draft",
  HIDDEN: "Hidden by admin",
  SUSPENDED: "Suspended by admin"
};
