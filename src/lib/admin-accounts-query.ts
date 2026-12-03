import { sortFields, type AccountKind, type AccountQuery, type ApprovalFilter, type SortField, type StatusFilter } from "@/lib/admin-accounts";

type Params = Record<string, string | string[] | undefined> | URLSearchParams;

const read = (params: Params, key: string) => {
  const value = params instanceof URLSearchParams ? params.get(key) : params[key];
  return (Array.isArray(value) ? value[0] : value) ?? undefined;
};

function date(value: string | undefined, endOfDay: boolean) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

export function parseAccountQuery(kind: AccountKind, params: Params): AccountQuery {
  const status = read(params, "status");
  const sort = read(params, "sort");
  const page = Number(read(params, "page"));
  return {
    kind,
    q: read(params, "q")?.slice(0, 100),
    status: (["ACTIVE", "DISABLED", "DELETED"].includes(status ?? "") ? status : "ALL") as StatusFilter,
    approval: (["APPROVED", "PENDING"].includes(read(params, "approval") ?? "") ? read(params, "approval") : "ALL") as ApprovalFilter,
    state: read(params, "state")?.slice(0, 40),
    from: date(read(params, "from"), false),
    to: date(read(params, "to"), true),
    sort: (sortFields as readonly string[]).includes(sort ?? "") ? (sort as SortField) : "createdAt",
    dir: read(params, "dir") === "asc" ? "asc" : "desc",
    page: Number.isFinite(page) && page > 0 ? page : 1,
    pageSize: Number(read(params, "pageSize")) || 25
  };
}

export function parseKind(value: string): AccountKind | null {
  return value === "customers" || value === "vendors" ? value : null;
}
