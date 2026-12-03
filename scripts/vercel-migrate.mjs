/**
 * Apply pending Prisma migrations during the Vercel PRODUCTION build, before `next build`.
 *
 * Why: `next build` prerenders pages (e.g. /vendors) that query the database. When the Prisma schema
 * is ahead of the production database (new columns such as Vendor.payoutMethod), the build fails
 * with P2022 "column does not exist". Running `prisma migrate deploy` first keeps them in sync.
 *
 * - Runs only when VERCEL_ENV=production (or MIGRATE_ON_BUILD=true). Preview builds never migrate.
 * - Uses a direct (non-pooled) connection: Prisma Migrate needs a session connection, which Neon's pooler
 *   does not provide. Uses DATABASE_URL_UNPOOLED when set; otherwise derives Neon's direct host from a
 *   pooled DATABASE_URL (host without "-pooler"). The password is never printed.
 * - Only applies committed migrations from prisma/migrations (never resets or drops data).
 * - Fails the build if a migration fails, so a broken deployment is never promoted.
 */
import { spawnSync } from "node:child_process";

const vercelEnv = process.env.VERCEL_ENV;
const forced = process.env.MIGRATE_ON_BUILD === "true";
if (vercelEnv !== "production" && !forced) {
  console.log(`[migrate] Skipping prisma migrate deploy (VERCEL_ENV=${vercelEnv ?? "unset"}).`);
  process.exit(0);
}

const candidates = ["DATABASE_URL_UNPOOLED", "POSTGRES_URL_NON_POOLING", "DIRECT_URL", "DATABASE_URL"];
const source = candidates.find((name) => process.env[name]?.trim());
if (!source) {
  console.error("[migrate] No database URL found (DATABASE_URL_UNPOOLED, POSTGRES_URL_NON_POOLING, DIRECT_URL or DATABASE_URL).");
  process.exit(1);
}
let url = process.env[source].trim();
let via = source;
if (source === "DATABASE_URL" && /-pooler\.|pgbouncer=true/.test(url)) {
  // Prisma Migrate holds a session advisory lock; through Neon's PgBouncer pooler the unlock can land on
  // another server connection and the lock leaks (P1002 on the next deploy). Neon's direct endpoint is the
  // same host without "-pooler" and accepts the same credentials, so derive it instead of using the pooler.
  try {
    const direct = new URL(url);
    direct.hostname = direct.hostname.replace("-pooler.", ".");
    direct.searchParams.delete("pgbouncer");
    url = direct.toString();
    via = "DATABASE_URL (direct Neon host derived from the pooled URL)";
  } catch {
    console.warn("[migrate] DATABASE_URL is a pooled connection and could not be converted. Add DATABASE_URL_UNPOOLED (Neon direct URL) to Vercel.");
  }
}

console.log(`[migrate] Applying pending migrations using ${via}…`);
const result = spawnSync("npx", ["prisma", "migrate", "deploy"], {
  stdio: ["inherit", "pipe", "pipe"],
  env: { ...process.env, DATABASE_URL: url },
  encoding: "utf8",
  shell: process.platform === "win32"
});
process.stdout.write(result.stdout ?? "");
process.stderr.write(result.stderr ?? "");
if (result.status !== 0) {
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  if (output.includes("P3005")) {
    console.error("[migrate] P3005: the production database has tables but no Prisma migration history. Baseline it once (see README / deployment notes), then redeploy.");
  } else if (output.includes("P3009") || output.includes("P3018")) {
    console.error("[migrate] A migration failed part-way. Inspect it with `npx prisma migrate status`, fix, then `npx prisma migrate resolve --applied|--rolled-back <name>`.");
  }
  process.exit(result.status ?? 1);
}
console.log("[migrate] Database is up to date.");
