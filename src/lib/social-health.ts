import { missingScopes } from "@/lib/meta-config";
import type { TokenInfo } from "@/lib/meta-client";

export const expiryWarningDays = 7;

export type ConnectionHealth = {
  status: "ACTIVE" | "EXPIRED";
  warning: string | null;
  missing: string[];
};

// Page tokens never expire, but the user token that produced them can be invalidated or lose permissions.
export function classifyConnectionHealth(info: TokenInfo, now = new Date()): ConnectionHealth {
  if (!info.isValid) return { status: "EXPIRED", warning: "The Meta access token is no longer valid. Reconnect Meta.", missing: [] };
  if (info.expiresAt && info.expiresAt <= now) return { status: "EXPIRED", warning: "The Meta access token has expired. Reconnect Meta.", missing: [] };
  const missing = missingScopes(info.scopes);
  if (missing.length) return { status: "ACTIVE", warning: `Missing Meta permissions: ${missing.join(", ")}. Reconnect and grant them.`, missing };
  if (info.expiresAt && info.expiresAt.getTime() - now.getTime() < expiryWarningDays * 86400000) {
    return { status: "ACTIVE", warning: `The Meta access token expires on ${info.expiresAt.toISOString().slice(0, 10)}. Reconnect Meta soon.`, missing: [] };
  }
  return { status: "ACTIVE", warning: null, missing: [] };
}

// An empty task list means Meta did not report tasks, which is treated as allowed.
export function pageCanPublish(tasks: readonly string[]) {
  return tasks.length === 0 || tasks.includes("CREATE_CONTENT") || tasks.includes("MANAGE");
}
