import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Cell } from "@/lib/tabular-export";
import { isAdminRole } from "@/lib/admin-roles";

export type AccountKind = "customers" | "vendors";
export type AccountStatus = "ACTIVE" | "DISABLED" | "DELETED";
export type StatusFilter = "ALL" | "ANY" | AccountStatus;
export type ApprovalFilter = "ALL" | "APPROVED" | "PENDING";
export const metricSortFields = ["orders", "amount", "products", "payout"] as const;
export const sortFields = ["name", "store", "email", "createdAt", "lastLoginAt", "status", ...metricSortFields] as const;
export type SortField = (typeof sortFields)[number];

export type AccountQuery = {
  kind: AccountKind;
  q?: string;
  status?: StatusFilter;
  approval?: ApprovalFilter;
  state?: string;
  from?: Date;
  to?: Date;
  sort?: SortField;
  dir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type AccountRow = {
  id: string;
  fullName: string;
  shopName: string | null;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  createdAt: Date;
  lastLoginAt: Date | null;
  status: AccountStatus;
  vendorApproved: boolean | null;
  vendorId: string | null;
  ownerName: string;
  orders: number;
  amount: number;
  products: number;
  payout: number;
};

export type Metrics = { orders: number; amount: number; products: number; payout: number };

export const maxExportRows = 50000;
const countedOrderExclusions = ["CANCELLED", "REFUNDED"] as const;
const terminalOrderStatuses = ["DELIVERED", "COMPLETED", "CANCELLED", "REFUNDED", "PAID_OUT"] as const;
const settledVendorPayouts = ["TRANSFERRED", "NO_PAYOUT_DUE"];
const openEarnings = ["PENDING", "APPROVED", "PROCESSING"];
const closedCampaigns = ["ENDED", "CANCELLED"] as const;
const openPostStatuses = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "PUBLISHING", "FAILED", "UNKNOWN"] as const;

const userSelect = {
  id: true, name: true, firstName: true, lastName: true, email: true, phone: true,
  createdAt: true, lastLoginAt: true, isActive: true, deletedAt: true,
  addresses: {
    select: { addressLine: true, addressLine2: true, city: true, state: true, postalCode: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }] as Prisma.AddressOrderByWithRelationInput[],
    take: 1
  },
  vendor: { select: { id: true, name: true, isApproved: true, addressLine: true, addressLine2: true, city: true, state: true, postalCode: true } }
} satisfies Prisma.UserSelect;

type UserRecord = Prisma.UserGetPayload<{ select: typeof userSelect }>;

export function statusOf(user: { isActive: boolean; deletedAt: Date | null }): AccountStatus {
  if (user.deletedAt) return "DELETED";
  return user.isActive ? "ACTIVE" : "DISABLED";
}

const noMetrics: Metrics = { orders: 0, amount: 0, products: 0, payout: 0 };
const chunk = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

// Spending/sales count paid orders that were not cancelled or refunded; order count is every order.
export async function accountMetrics(prisma: PrismaClient, kind: AccountKind, users: Array<{ id: string; vendor?: { id: string } | null }>) {
  const result = new Map<string, Metrics>();
  for (const batch of chunk(users, 2000)) {
    if (kind === "customers") {
      const ids = batch.map((user) => user.id);
      const [all, paid] = await Promise.all([
        prisma.order.groupBy({ by: ["userId"], where: { userId: { in: ids } }, _count: { _all: true } }),
        prisma.order.groupBy({ by: ["userId"], where: { userId: { in: ids }, paymentStatus: "PAID", status: { notIn: [...countedOrderExclusions] } }, _sum: { total: true } })
      ]);
      const spend = new Map(paid.map((row) => [row.userId, Number(row._sum.total ?? 0)]));
      for (const row of all) result.set(row.userId, { ...noMetrics, orders: row._count._all, amount: spend.get(row.userId) ?? 0 });
    } else {
      const byVendor = new Map(batch.flatMap((user) => (user.vendor ? [[user.vendor.id, user.id] as const] : [])));
      const vendorIds = [...byVendor.keys()];
      if (!vendorIds.length) continue;
      const [sales, payouts, products] = await Promise.all([
        prisma.$queryRaw<Array<{ vendorId: string; orders: bigint; sales: Prisma.Decimal | null }>>`
          SELECT oi."vendorId" AS "vendorId", COUNT(DISTINCT oi."orderId") AS orders,
            SUM(oi."unitPrice" * oi."quantity") FILTER (WHERE o."paymentStatus" = 'PAID' AND o."status"::text NOT IN ('CANCELLED', 'REFUNDED')) AS sales
          FROM "OrderItem" oi JOIN "Order" o ON o."id" = oi."orderId"
          WHERE oi."vendorId" = ANY(${vendorIds}::text[]) GROUP BY oi."vendorId"`,
        prisma.vendorPayout.groupBy({ by: ["vendorId"], where: { vendorId: { in: vendorIds }, status: { notIn: settledVendorPayouts } }, _sum: { amount: true } }),
        prisma.product.groupBy({ by: ["vendorId"], where: { vendorId: { in: vendorIds } }, _count: { _all: true } })
      ]);
      const fill = (vendorId: string | null, patch: Partial<Metrics>) => {
        const userId = vendorId ? byVendor.get(vendorId) : undefined;
        if (userId) result.set(userId, { ...(result.get(userId) ?? noMetrics), ...patch });
      };
      for (const row of sales) fill(row.vendorId, { orders: Number(row.orders), amount: Number(row.sales ?? 0) });
      for (const row of payouts) fill(row.vendorId, { payout: Number(row._sum.amount ?? 0) });
      for (const row of products) fill(row.vendorId, { products: row._count._all });
    }
  }
  return result;
}

function toRow(user: UserRecord, kind: AccountKind, metrics: Metrics = noMetrics): AccountRow {
  const place = kind === "vendors" && user.vendor ? user.vendor : user.addresses[0];
  return {
    ...metrics,
    vendorId: user.vendor?.id ?? null,
    ownerName: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.name || "",
    id: user.id,
    fullName: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.name || "",
    shopName: kind === "vendors" ? user.vendor?.name ?? null : null,
    email: user.email ?? "",
    phone: user.phone ?? "",
    address: [place?.addressLine, place?.addressLine2].filter(Boolean).join(", "),
    city: place?.city ?? "",
    state: place?.state ?? "",
    postalCode: place?.postalCode ?? "",
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    status: statusOf(user),
    vendorApproved: kind === "vendors" ? user.vendor?.isApproved ?? null : null
  };
}

function buildWhere(query: AccountQuery): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [query.kind === "vendors" ? { vendor: { isNot: null } } : { role: "CUSTOMER" }];
  const status = query.status ?? "ALL";
  if (status === "DELETED") and.push({ deletedAt: { not: null } });
  else if (status !== "ANY") {
    and.push({ deletedAt: null });
    if (status === "ACTIVE") and.push({ isActive: true });
    if (status === "DISABLED") and.push({ isActive: false });
  }
  if (query.kind === "vendors" && query.approval === "APPROVED") and.push({ vendor: { is: { isApproved: true } } });
  if (query.kind === "vendors" && query.approval === "PENDING") and.push({ vendor: { is: { isApproved: false } } });
  const text = query.q?.trim().slice(0, 100);
  if (text) {
    const contains = { contains: text, mode: "insensitive" as const };
    and.push({
      OR: [
        { name: contains }, { firstName: contains }, { lastName: contains }, { email: contains }, { phone: contains },
        { addresses: { some: { OR: [{ city: contains }, { postalCode: contains }, { addressLine: contains }] } } },
        { vendor: { is: { OR: [{ name: contains }, { city: contains }, { postalCode: contains }, { addressLine: contains }] } } }
      ]
    });
  }
  const state = query.state?.trim().slice(0, 40);
  if (state) {
    const equals = { equals: state, mode: "insensitive" as const };
    and.push({ OR: [{ addresses: { some: { state: equals } } }, { vendor: { is: { state: equals } } }] });
  }
  if (query.from || query.to) and.push({ createdAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } });
  return { AND: and };
}

function buildOrder(sort: SortField = "createdAt", dir: "asc" | "desc" = "desc"): Prisma.UserOrderByWithRelationInput[] {
  const primary: Prisma.UserOrderByWithRelationInput =
    sort === "name" ? { name: dir }
      : sort === "store" ? { vendor: { name: dir } }
      : sort === "email" ? { email: dir }
        : sort === "lastLoginAt" ? { lastLoginAt: { sort: dir, nulls: "last" } }
          : sort === "status" ? { isActive: dir }
            : { createdAt: dir };
  return [primary, { id: "asc" }];
}

const isMetricSort = (sort: SortField | undefined): sort is (typeof metricSortFields)[number] => (metricSortFields as readonly string[]).includes(sort ?? "");

export async function listAccounts(prisma: PrismaClient, query: AccountQuery) {
  const pageSize = Math.min(Math.max(Math.trunc(query.pageSize ?? 25), 5), 100);
  const where = buildWhere(query);
  if (isMetricSort(query.sort)) {
    // Metrics are aggregated, so sort the matching set in memory (capped) and page afterwards.
    const field = query.sort;
    const factor = query.dir === "asc" ? 1 : -1;
    const matches = await prisma.user.findMany({ where, select: { id: true, vendor: { select: { id: true } } }, take: maxExportRows });
    const metrics = await accountMetrics(prisma, query.kind, matches);
    const ordered = matches.map((user) => user.id).sort((a, b) => factor * ((metrics.get(a)?.[field] ?? 0) - (metrics.get(b)?.[field] ?? 0)) || a.localeCompare(b));
    const total = ordered.length;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Math.max(Math.trunc(query.page ?? 1), 1), pages);
    const pageIds = ordered.slice((page - 1) * pageSize, page * pageSize);
    const users = await prisma.user.findMany({ where: { id: { in: pageIds } }, select: userSelect });
    const byId = new Map(users.map((user) => [user.id, user]));
    return { rows: pageIds.flatMap((id) => { const user = byId.get(id); return user ? [toRow(user, query.kind, metrics.get(id))] : []; }), total, page, pages, pageSize };
  }
  const total = await prisma.user.count({ where });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(Math.trunc(query.page ?? 1), 1), pages);
  const users = await prisma.user.findMany({ where, select: userSelect, orderBy: buildOrder(query.sort, query.dir), skip: (page - 1) * pageSize, take: pageSize });
  const metrics = await accountMetrics(prisma, query.kind, users);
  return { rows: users.map((user) => toRow(user, query.kind, metrics.get(user.id))), total, page, pages, pageSize };
}

export async function exportAccounts(prisma: PrismaClient, query: AccountQuery) {
  const sort = isMetricSort(query.sort) ? undefined : query.sort;
  const users = await prisma.user.findMany({ where: buildWhere(query), select: userSelect, orderBy: buildOrder(sort, query.dir), take: maxExportRows });
  const metrics = await accountMetrics(prisma, query.kind, users);
  return users.map((user) => toRow(user, query.kind, metrics.get(user.id)));
}

export async function accountSummary(prisma: PrismaClient) {
  const customers: Prisma.UserWhereInput = { role: "CUSTOMER", deletedAt: null };
  const vendors: Prisma.UserWhereInput = { vendor: { isNot: null }, deletedAt: null };
  const [totalCustomers, activeCustomers, totalVendors, activeVendors, sales, payouts] = await Promise.all([
    prisma.user.count({ where: customers }),
    prisma.user.count({ where: { ...customers, isActive: true } }),
    prisma.user.count({ where: vendors }),
    prisma.user.count({ where: { ...vendors, isActive: true, vendor: { is: { isApproved: true } } } }),
    prisma.order.aggregate({ where: { paymentStatus: "PAID", status: { notIn: [...countedOrderExclusions] } }, _sum: { total: true } }),
    prisma.vendorPayout.aggregate({ where: { status: { notIn: settledVendorPayouts } }, _sum: { amount: true } })
  ]);
  return { totalCustomers, activeCustomers, totalVendors, activeVendors, totalSales: Number(sales._sum.total ?? 0), pendingPayouts: Number(payouts._sum.amount ?? 0) };
}

export function exportTable(kind: AccountKind, rows: AccountRow[]): { headers: string[]; cells: Cell[][] } {
  if (kind === "vendors") {
    return {
      headers: ["Vendor ID", "Store Name", "Owner Name", "Email", "Phone", "Address", "City", "State", "ZIP Code", "Joined Date", "Product Count", "Total Orders", "Total Sales", "Pending Payout", "Status", "Approval"],
      cells: rows.map((row) => [row.vendorId, row.shopName, row.ownerName, row.email, row.phone, row.address, row.city, row.state, row.postalCode, row.createdAt, row.products, row.orders, row.amount, row.payout, row.status, row.vendorApproved ? "Approved" : "Pending"])
    };
  }
  return {
    headers: ["Customer ID", "Name", "Email", "Phone", "Address", "City", "State", "ZIP Code", "Join Date", "Last Login", "Total Orders", "Total Spending", "Status"],
    cells: rows.map((row) => [row.id, row.fullName, row.email, row.phone, row.address, row.city, row.state, row.postalCode, row.createdAt, row.lastLoginAt, row.orders, row.amount, row.status])
  };
}

export type Dependency = { code: string; label: string; count: number; kind: "active" | "history" };
export type DeletionReport = {
  role: string;
  dependencies: Dependency[];
  activeCount: number;
  historyCount: number;
  canHardDelete: boolean;
};

type Db = PrismaClient | Prisma.TransactionClient;

export async function inspectDeletion(db: Db, userId: string): Promise<DeletionReport | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, role: true, vendor: { select: { id: true, stripeAccountId: true } } } });
  if (!user) return null;
  const vendorId = user.vendor?.id;
  const openOrder = { status: { notIn: [...terminalOrderStatuses] } };
  const live = { in: [...openPostStatuses] };
  const [
    activeOrders, vendorActiveOrders, affiliatePayoutsOpen, affiliateWallet, affiliateEarningsOpen, affiliateLinks,
    socialCampaignsOpen, socialPostsOpen, vendorPayoutsOpen, vendorWallet, vendorAffiliateLinks, vendorAffiliateEarnings, vendorSocial,
    orders, disputes, returns, reviews, ledger, emailActivity, earnings, payouts, clicks, attributions, payoutAccount, socialConnections,
    socialCampaigns, socialPosts, socialApprovals, disputeAudits, returnAudits, shipmentAudits,
    products, orderItems, shipments, vendorPayouts, vendorLedger, vendorReturns, bankPayouts, vendorSocialLinks
  ] = await Promise.all([
    db.order.count({ where: { userId, ...openOrder } }),
    vendorId ? db.orderItem.count({ where: { vendorId, order: openOrder } }) : 0,
    db.affiliatePayout.count({ where: { affiliateId: userId, status: { not: "PAID" } } }),
    db.affiliateWallet.findUnique({ where: { affiliateId: userId } }),
    db.affiliateEarning.count({ where: { affiliateId: userId, status: { in: openEarnings } } }),
    db.affiliateLink.count({ where: { userId } }),
    db.socialCampaign.count({ where: { createdById: userId, status: { notIn: [...closedCampaigns] } } }),
    db.socialPost.count({ where: { createdById: userId, status: live } }),
    vendorId ? db.vendorPayout.count({ where: { vendorId, status: { notIn: settledVendorPayouts } } }) : 0,
    vendorId ? db.vendorWallet.findUnique({ where: { vendorId } }) : null,
    vendorId ? db.affiliateLink.count({ where: { vendorId } }) : 0,
    vendorId ? db.affiliateEarning.count({ where: { status: { in: openEarnings }, orderItem: { vendorId } } }) : 0,
    vendorId ? db.socialPost.count({ where: { status: live, OR: [{ product: { vendorId } }, { link: { vendorId } }] } }) : 0,
    db.order.count({ where: { userId } }),
    db.deliveryDispute.count({ where: { customerId: userId } }),
    db.returnCase.count({ where: { customerId: userId } }),
    db.review.count({ where: { userId } }),
    db.financialLedgerEntry.count({ where: { userId } }),
    db.orderEmailActivity.count({ where: { userId } }),
    db.affiliateEarning.count({ where: { affiliateId: userId } }),
    db.affiliatePayout.count({ where: { affiliateId: userId } }),
    db.affiliateClickEvent.count({ where: { affiliateId: userId } }),
    db.affiliateAttribution.count({ where: { affiliateId: userId } }),
    db.affiliatePayoutAccount.count({ where: { userId } }),
    db.socialConnection.count({ where: { connectedById: userId } }),
    db.socialCampaign.count({ where: { createdById: userId } }),
    db.socialPost.count({ where: { createdById: userId } }),
    db.socialPostApproval.count({ where: { actorId: userId } }),
    db.deliveryDisputeAudit.count({ where: { actorId: userId } }),
    db.returnCaseAudit.count({ where: { actorId: userId } }),
    db.shipmentStatusAudit.count({ where: { actorId: userId } }),
    vendorId ? db.product.count({ where: { vendorId } }) : 0,
    vendorId ? db.orderItem.count({ where: { vendorId } }) : 0,
    vendorId ? db.shipment.count({ where: { vendorId } }) : 0,
    vendorId ? db.vendorPayout.count({ where: { vendorId } }) : 0,
    vendorId ? db.financialLedgerEntry.count({ where: { vendorId } }) : 0,
    vendorId ? db.returnCase.count({ where: { vendorId } }) : 0,
    vendorId ? db.stripeBankPayout.count({ where: { vendorId } }) : 0,
    vendorId ? db.socialLink.count({ where: { vendorId } }) : 0
  ]);

  const nonZero = (wallet: Record<string, unknown> | null, keys: string[]) =>
    wallet ? keys.filter((key) => Number(wallet[key]) !== 0).length : 0;
  const affiliateBalances = nonZero(affiliateWallet, ["pendingBalance", "approvedBalance", "processingBalance", "recoveryBalance"]);
  const vendorBalances = nonZero(vendorWallet, ["pendingBalance", "availableBalance", "recoveryBalance"]);

  const active = (code: string, label: string, count: number): Dependency => ({ code, label, count, kind: "active" });
  const history = (code: string, label: string, count: number): Dependency => ({ code, label, count, kind: "history" });
  const dependencies = [
    active("active_orders", "Active orders", activeOrders + vendorActiveOrders),
    active("pending_payouts", "Pending payouts or wallet balances", affiliatePayoutsOpen + vendorPayoutsOpen + affiliateBalances + vendorBalances),
    active("active_affiliate", "Active affiliate records", affiliateLinks + affiliateEarningsOpen + vendorAffiliateLinks + vendorAffiliateEarnings),
    active("social_campaigns", "Open social campaigns or posts", socialCampaignsOpen + socialPostsOpen + vendorSocial),
    history("orders", "Order history", orders + orderItems),
    history("payments", "Payment and payout history", ledger + vendorLedger + vendorPayouts + bankPayouts + payouts + earnings + (payoutAccount ? 1 : 0) + (user.vendor?.stripeAccountId ? 1 : 0) + (affiliateWallet ? 1 : 0) + (vendorWallet ? 1 : 0)),
    history("returns", "Returns and delivery disputes", returns + vendorReturns + disputes),
    history("reviews", "Reviews", reviews),
    history("products", "Products and shipments", products + shipments + vendorSocialLinks),
    history("affiliate_history", "Affiliate clicks and attributions", clicks + attributions),
    history("social_history", "Social connections, campaigns and posts", socialConnections + socialCampaigns + socialPosts + socialApprovals),
    history("audit", "Audit and email history", disputeAudits + returnAudits + shipmentAudits + emailActivity)
  ].filter((item) => item.count > 0);

  const activeCount = dependencies.filter((item) => item.kind === "active").reduce((sum, item) => sum + item.count, 0);
  const historyCount = dependencies.filter((item) => item.kind === "history").reduce((sum, item) => sum + item.count, 0);
  return { role: user.role, dependencies, activeCount, historyCount, canHardDelete: dependencies.length === 0 && (user.role === "CUSTOMER" || user.role === "VENDOR") };
}

export type AccountAction = "disable" | "enable" | "restore" | "soft_delete" | "hard_delete";
export type ActionResult =
  | { ok: true; action: AccountAction; message: string }
  | { ok: false; status: number; error: string; report?: DeletionReport };

async function audit(db: Db, entry: { actorId: string; targetId: string; targetEmail: string | null; targetRole: string; action: string; detail?: Prisma.InputJsonValue }) {
  await db.adminAccountAudit.create({ data: { ...entry, detail: entry.detail ?? undefined } });
}

export async function applyAccountAction(
  prisma: PrismaClient,
  input: { actorId: string; targetId: string; action: AccountAction; force?: boolean }
): Promise<ActionResult> {
  const { actorId, targetId, action } = input;
  if (actorId === targetId) return { ok: false, status: 400, error: "You cannot change your own account here." };
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true, email: true, role: true, isActive: true, deletedAt: true, vendor: { select: { id: true } } } });
  if (!target) return { ok: false, status: 404, error: "Account not found." };
  if (isAdminRole(target.role)) return { ok: false, status: 400, error: "Administrator accounts cannot be changed here." };
  if (target.role !== "CUSTOMER" && !target.vendor) return { ok: false, status: 400, error: "Only customer and vendor accounts can be managed here." };
  const base = { actorId, targetId, targetEmail: target.email, targetRole: target.vendor ? "VENDOR" : target.role };
  const deactivateVendor = async (tx: Prisma.TransactionClient) => {
    if (!target.vendor) return;
    await tx.vendor.update({ where: { id: target.vendor.id }, data: { isApproved: false } });
    await tx.product.updateMany({ where: { vendorId: target.vendor.id }, data: { isActive: false } });
  };

  if (action === "disable") {
    if (target.deletedAt) return { ok: false, status: 409, error: "This account is deleted. Restore it first." };
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: targetId }, data: { isActive: false } });
      await deactivateVendor(tx);
      await audit(tx, { ...base, action: "DISABLE" });
    });
    return { ok: true, action, message: "Account disabled." };
  }
  if (action === "enable") {
    if (target.deletedAt) return { ok: false, status: 409, error: "This account is deleted. Restore it first." };
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: targetId }, data: { isActive: true } });
      await audit(tx, { ...base, action: "ENABLE" });
    });
    return { ok: true, action, message: target.vendor ? "Account enabled. Re-approve the vendor and products to list them again." : "Account enabled." };
  }
  if (action === "restore") {
    if (!target.deletedAt) return { ok: false, status: 409, error: "This account is not deleted." };
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: targetId }, data: { deletedAt: null, deletedById: null, isActive: true } });
      await audit(tx, { ...base, action: "RESTORE" });
    });
    return { ok: true, action, message: "Account restored." };
  }

  const report = await inspectDeletion(prisma, targetId);
  if (!report) return { ok: false, status: 404, error: "Account not found." };

  if (action === "soft_delete") {
    if (target.deletedAt) return { ok: false, status: 409, error: "This account is already deleted." };
    if (report.activeCount > 0 && !input.force) {
      return { ok: false, status: 409, error: "This account has active dependencies. Cancel them first, or confirm soft delete.", report };
    }
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: targetId }, data: { isActive: false, deletedAt: new Date(), deletedById: actorId, marketingEmailsEnabled: false } });
      await deactivateVendor(tx);
      await audit(tx, { ...base, action: "SOFT_DELETE", detail: { forced: Boolean(input.force && report.activeCount > 0), dependencies: report.dependencies.map((item) => `${item.code}:${item.count}`) } });
    });
    return { ok: true, action, message: "Account soft-deleted. Order, payment and audit history is kept." };
  }

  if (!report.canHardDelete) {
    return { ok: false, status: 409, error: "Permanent delete is blocked because this account has linked records. Use soft delete.", report };
  }
  try {
    await prisma.$transaction(async (tx) => {
      const fresh = await inspectDeletion(tx, targetId);
      if (!fresh?.canHardDelete) throw new HardDeleteBlocked();
      await audit(tx, { ...base, action: "HARD_DELETE" });
      await tx.user.delete({ where: { id: targetId } });
    });
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
    if (error instanceof HardDeleteBlocked || code === "P2003" || code === "P2014") {
      return { ok: false, status: 409, error: "Permanent delete is blocked because this account has linked records. Use soft delete.", report: (await inspectDeletion(prisma, targetId)) ?? report };
    }
    throw error;
  }
  return { ok: true, action, message: "Account permanently deleted." };
}

class HardDeleteBlocked extends Error {}

const text = (max: number) => z.string().trim().max(max).optional();
export const profileEditSchema = z.object({
  firstName: text(60), lastName: text(60), phone: text(30),
  addressLine: text(200), addressLine2: text(200), city: text(80), state: text(40),
  postalCode: z.string().trim().max(10).regex(/^(\d{5}(-\d{4})?)?$/, "ZIP code must be 5 digits or ZIP+4.").optional()
}).strict().refine((value) => Object.keys(value).length > 0, "Provide at least one field.");

export async function editAccountProfile(prisma: PrismaClient, actorId: string, targetId: string, input: z.infer<typeof profileEditSchema>): Promise<ActionResult | { ok: true; action: "edit"; message: string }> {
  const target = await prisma.user.findUnique({
    where: { id: targetId },
    select: { id: true, email: true, role: true, name: true, firstName: true, lastName: true, phone: true, deletedAt: true, vendor: { select: { id: true } }, addresses: { select: { id: true }, orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }], take: 1 } }
  });
  if (!target) return { ok: false, status: 404, error: "Account not found." };
  if (isAdminRole(target.role) || (target.role !== "CUSTOMER" && !target.vendor)) return { ok: false, status: 400, error: "Only customer and vendor accounts can be edited here." };
  if (target.deletedAt) return { ok: false, status: 409, error: "Restore this account before editing." };

  const userData: Prisma.UserUpdateInput = {};
  if (input.firstName !== undefined) userData.firstName = input.firstName || null;
  if (input.lastName !== undefined) userData.lastName = input.lastName || null;
  if (input.phone !== undefined) userData.phone = input.phone || null;
  const first = input.firstName ?? target.firstName;
  const last = input.lastName ?? target.lastName;
  if (input.firstName !== undefined || input.lastName !== undefined) userData.name = [first, last].filter(Boolean).join(" ") || target.name;

  const address = {
    ...(input.addressLine !== undefined ? { addressLine: input.addressLine } : {}),
    ...(input.addressLine2 !== undefined ? { addressLine2: input.addressLine2 || null } : {}),
    ...(input.city !== undefined ? { city: input.city } : {}),
    ...(input.state !== undefined ? { state: input.state || null } : {}),
    ...(input.postalCode !== undefined ? { postalCode: input.postalCode || null } : {})
  };
  const hasAddress = Object.keys(address).length > 0;
  const required = ["addressLine", "city"] as const;
  if (hasAddress && !target.vendor && !target.addresses[0] && required.some((key) => !input[key])) {
    return { ok: false, status: 400, error: "Address line and city are required to add an address." };
  }

  await prisma.$transaction(async (tx) => {
    if (Object.keys(userData).length) await tx.user.update({ where: { id: targetId }, data: userData });
    if (hasAddress) {
      if (target.vendor) await tx.vendor.update({ where: { id: target.vendor.id }, data: address });
      else if (target.addresses[0]) {
        const { addressLine, city, ...rest } = address as { addressLine?: string; city?: string };
        await tx.address.update({ where: { id: target.addresses[0].id }, data: { ...rest, ...(addressLine ? { addressLine } : {}), ...(city ? { city } : {}) } });
      } else {
        await tx.address.create({
          data: { userId: targetId, recipientName: [first, last].filter(Boolean).join(" ") || target.name || "Customer", phone: input.phone || target.phone || "Not provided", addressLine: input.addressLine!, addressLine2: input.addressLine2 || null, city: input.city!, state: input.state || null, postalCode: input.postalCode || null, isDefault: true }
        });
      }
    }
    await audit(tx, { actorId, targetId, targetEmail: target.email, targetRole: target.vendor ? "VENDOR" : target.role, action: "EDIT", detail: { fields: Object.keys(input) } });
  });
  return { ok: true, action: "edit", message: "Profile updated." };
}

export async function accountProfile(prisma: PrismaClient, userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      ...userSelect,
      role: true, about: true, deletedById: true,
      addresses: { select: { label: true, recipientName: true, phone: true, addressLine: true, addressLine2: true, city: true, state: true, postalCode: true, isDefault: true }, orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }] },
      vendor: { select: { id: true, name: true, isApproved: true, addressLine: true, addressLine2: true, city: true, state: true, postalCode: true, stripeAccountStatus: true } },
      _count: { select: { orders: true } }
    }
  });
  if (!user || (user.role !== "CUSTOMER" && !user.vendor)) return null;
  const [deletion, history] = await Promise.all([
    inspectDeletion(prisma, userId),
    prisma.adminAccountAudit.findMany({ where: { targetId: userId }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, actorId: true, action: true, createdAt: true } })
  ]);
  return { user, status: statusOf(user), deletion, history };
}
