import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type CjLogKind = "AUTH" | "IMPORT" | "INVENTORY_SYNC" | "PRODUCT_SYNC" | "ORDER" | "PAYMENT" | "TRACKING" | "WEBHOOK" | "API_ERROR" | "SETTINGS" | "AUDIT" | "JOB" | "CRON";
export type CjLogLevel = "INFO" | "WARN" | "ERROR";

const SECRET_KEY_PATTERN = /token|api[-_]?key|secret|openid|password|authorization/i;

/** Removes anything that looks like a credential before it is written to a log row. */
export function redactCjDetail(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactCjDetail(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, SECRET_KEY_PATTERN.test(key) ? "[redacted]" : redactCjDetail(item, depth + 1)]));
  }
  if (typeof value === "string") {
    // CJ API keys look like "CJ123456@api@<hex>"; tokens are long opaque strings.
    return value.replace(/CJ\d+@api@[A-Za-z0-9]+/g, "[redacted]").slice(0, 2000);
  }
  return value;
}

/** Writes a CJ log row. Never throws: logging must not break the operation being logged. */
export async function cjLog(kind: CjLogKind, level: CjLogLevel, message: string, extra: { ref?: string | null; detail?: unknown; actorId?: string | null } = {}) {
  try {
    await prisma.cjLog.create({
      data: {
        kind,
        level,
        message: String(redactCjDetail(message)).slice(0, 1000),
        ref: extra.ref ?? null,
        detail: extra.detail === undefined ? undefined : (redactCjDetail(extra.detail) as Prisma.InputJsonValue),
        actorId: extra.actorId ?? null
      }
    });
  } catch (error) {
    console.error("[cj] Could not write CJ log.", error instanceof Error ? error.message : "unexpected error");
  }
}
