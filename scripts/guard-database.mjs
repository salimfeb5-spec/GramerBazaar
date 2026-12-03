/**
 * GramerBazaar database isolation guard.
 *
 * Runs before every build and before `prisma migrate deploy`. It refuses to continue when any
 * database URL in the environment points at the myUSAbazaar database, so a copied .env or a
 * mis-set Vercel variable can never make GramerBazaar read, write or migrate myUSAbazaar data.
 *
 * Blocked Neon endpoints are stored only as SHA-256 hashes of the endpoint ID (the "ep-..." part
 * of the host, without "-pooler"), so the other project's host is not written in this repository.
 * The URL and password are never printed.
 */
import { createHash } from "node:crypto";

const BLOCKED_ENDPOINT_HASHES = new Set([
  "4621f68ab3b637e8b1cf55ff73237fe95d4f6a49b65a7b2255b89e8a2a41a056" // myUSAbazaar production
]);

const VARIABLES = ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "POSTGRES_URL", "POSTGRES_URL_NON_POOLING", "POSTGRES_PRISMA_URL", "DIRECT_URL"];

function endpointId(raw) {
  try {
    const host = new URL(raw.trim()).hostname.toLowerCase();
    return host.split(".")[0].replace(/-pooler$/, "");
  } catch {
    return null;
  }
}

const offending = [];
for (const name of VARIABLES) {
  const value = process.env[name];
  if (!value?.trim()) continue;
  const id = endpointId(value);
  if (id && BLOCKED_ENDPOINT_HASHES.has(createHash("sha256").update(id).digest("hex"))) offending.push(name);
}

if (offending.length) {
  console.error(`[guard-database] BLOCKED: ${offending.join(", ")} points at the myUSAbazaar database.`);
  console.error("[guard-database] GramerBazaar must use its own Neon database (GramerBazaar). Fix the environment variable and retry.");
  process.exit(1);
}

if (process.env.VERCEL && !process.env.DATABASE_URL?.trim()) {
  console.warn("[guard-database] DATABASE_URL is not set for this Vercel environment. Pages that read the database will fail.");
}

console.log("[guard-database] OK — no myUSAbazaar database URL detected.");
