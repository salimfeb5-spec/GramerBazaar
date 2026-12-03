type SessionTokenTimes = {
  authTimeMs?: unknown;
  iat?: unknown;
};

export type ResolvedSessionTime = {
  authTimeMs: number;
  stable: boolean;
};

export function resolveSessionTime(
  token: SessionTokenTimes,
  isNewSignIn: boolean,
  nowMs = Date.now()
): ResolvedSessionTime {
  if (isNewSignIn) return { authTimeMs: nowMs, stable: true };
  if (typeof token.authTimeMs === "number" && Number.isSafeInteger(token.authTimeMs)) {
    return { authTimeMs: token.authTimeMs, stable: true };
  }
  if (typeof token.iat === "number" && Number.isFinite(token.iat)) {
    return { authTimeMs: token.iat * 1000, stable: false };
  }
  return { authTimeMs: nowMs, stable: false };
}

export function wasSessionRevokedByPasswordReset(
  passwordChangedAt: Date | null,
  sessionTime: ResolvedSessionTime
): boolean {
  return passwordChangedAt !== null &&
    (!sessionTime.stable || sessionTime.authTimeMs <= passwordChangedAt.getTime());
}
