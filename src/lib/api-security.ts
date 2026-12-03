import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { configuredSiteOrigins } from "@/lib/site-url";

type MutationLimits = {
  key: string;
  limit: number;
  windowMs: number;
};

const localRateBuckets = new Map<string, { hits: number; resetAt: number }>();
let lastRateLimitCleanup = 0;

function requestAddress(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  return request.headers.get("x-real-ip")?.trim() ||
    forwarded?.split(",").at(-1)?.trim() ||
    "unknown";
}

function getOrigin(value: string | null) {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export async function rateLimitRequest(request: Request, limits: MutationLimits) {
  const addressHash = createHash("sha256").update(requestAddress(request)).digest("hex");
  const key = `${limits.key}:${addressHash}`;
  const now = new Date();
  const resetAt = new Date(now.getTime() + limits.windowMs);
  if (!process.env.DATABASE_URL) {
    const current = localRateBuckets.get(key);
    const bucket = !current || current.resetAt <= now.getTime()
      ? { hits: 1, resetAt: resetAt.getTime() }
      : { ...current, hits: current.hits + 1 };
    localRateBuckets.set(key, bucket);
    if (localRateBuckets.size > 2000) {
      for (const [bucketKey, stored] of localRateBuckets) {
        if (stored.resetAt <= now.getTime()) localRateBuckets.delete(bucketKey);
      }
    }
    if (bucket.hits <= limits.limit) return null;
    return NextResponse.json(
      { error: "Too many requests. Please wait before trying again." },
      { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil((bucket.resetAt - now.getTime()) / 1000))) } }
    );
  }

  const buckets = await prisma.$queryRaw<Array<{ hits: number; resetAt: Date }>>(
    Prisma.sql`
      INSERT INTO "RateLimitBucket" ("key", "hits", "resetAt")
      VALUES (${key}, 1, ${resetAt})
      ON CONFLICT ("key") DO UPDATE SET
        "hits" = CASE
          WHEN "RateLimitBucket"."resetAt" <= ${now} THEN 1
          ELSE "RateLimitBucket"."hits" + 1
        END,
        "resetAt" = CASE
          WHEN "RateLimitBucket"."resetAt" <= ${now} THEN ${resetAt}
          ELSE "RateLimitBucket"."resetAt"
        END
      RETURNING "hits", "resetAt"
    `
  );
  const bucket = buckets[0];
  if (!bucket) throw new Error("Rate limiter did not return its updated bucket.");
  if (now.getTime() - lastRateLimitCleanup > 60_000) {
    try {
      await prisma.rateLimitBucket.deleteMany({ where: { resetAt: { lt: now } } });
      lastRateLimitCleanup = now.getTime();
    } catch (error) {
      console.error("Could not clean expired rate-limit buckets.", error);
    }
  }
  if (bucket.hits <= limits.limit) return null;

  return NextResponse.json(
    { error: "Too many requests. Please wait before trying again." },
    {
      status: 429,
      headers: { "Retry-After": String(Math.max(1, Math.ceil((bucket.resetAt.getTime() - now.getTime()) / 1000))) }
    }
  );
}

/**
 * Same-origin check for browser mutations (CSRF protection). Accepted origins:
 *   - the host the request was actually sent to (Vercel sets x-forwarded-host / x-forwarded-proto)
 *   - the configured site URL (NEXTAUTH_URL / AUTH_URL / Vercel production domain) and its www/apex twin
 * Previously only NEXTAUTH_URL was accepted, so a www/apex mismatch or a stale NEXTAUTH_URL made every
 * checkout POST fail with 403 "This request could not be verified."
 */
function allowedOrigins(request: Request) {
  const origins = configuredSiteOrigins();
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (host) {
    const proto = request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol.replace(":", "");
    const own = getOrigin(`${proto.split(",")[0].trim()}://${host.split(",")[0].trim()}`);
    if (own) origins.add(own);
  }
  origins.add(new URL(request.url).origin);
  return origins;
}

export async function protectMutation(request: Request, limits: MutationLimits) {
  const originHeader = request.headers.get("origin");
  const requestOrigin = originHeader ? getOrigin(originHeader) : getOrigin(request.headers.get("referer"));

  if (
    request.headers.get("sec-fetch-site") === "cross-site" ||
    !requestOrigin ||
    !allowedOrigins(request).has(requestOrigin)
  ) {
    console.warn("Blocked a mutation from an unexpected origin.", { requestOrigin, allowed: [...allowedOrigins(request)] });
    return NextResponse.json({ error: "This request could not be verified." }, { status: 403 });
  }

  return rateLimitRequest(request, limits);
}
