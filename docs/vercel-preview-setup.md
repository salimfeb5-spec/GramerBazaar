# GramerBazaar — Vercel Preview setup

Goal: test the real site on a Vercel **Preview** deployment, backed by the **GramerBazaar** Neon
database, without touching myUSAbazaar or promoting anything to production.

## 1. Create a new Vercel project

1. Vercel → **Add New… → Project** → import `salimfeb5-spec/GramerBazaar`.
2. Framework: Next.js (auto). Build command: leave default — Vercel runs `npm run vercel-build`.
3. **Do not** reuse or link the `my-us-abazaar` project. If the local folder still has a `.vercel`
   folder, delete it before using the Vercel CLI there.
4. Settings → Git → Production Branch: `main`. Pushes to other branches create Preview deployments.

## 2. Environment variables (Settings → Environment Variables)

Set these for **Preview** first (and later Production with production values):

| Variable | Value |
|---|---|
| `DATABASE_URL` | GramerBazaar Neon **pooled** connection string |
| `DATABASE_URL_UNPOOLED` | GramerBazaar Neon **direct** connection string |
| `MIGRATE_ON_BUILD` | `true` (Preview only — applies committed migrations to the GramerBazaar DB) |
| `AUTH_SECRET` / `NEXTAUTH_SECRET` | new random value: `openssl rand -base64 32` |
| `AUTH_TRUST_HOST` | `true` |
| `ADMIN_EMAIL` | your admin email |
| `CRON_SECRET` | new random value |
| `CASH_ON_DELIVERY_ENABLED` | `true` |

Leave `NEXTAUTH_URL` and `NEXT_PUBLIC_SITE_URL` **unset for Preview** (Auth.js uses the preview
URL automatically; `NEXT_PUBLIC_SITE_URL` must equal `https://gramerbazaar.com` if set).

Optional, only with **new GramerBazaar** accounts/keys: SMTP (`SMTP_*`), Cloudinary (`CLOUDINARY_*`,
needed for image uploads), Google/Facebook sign-in, OpenAI, Stripe *test* keys, VAPID push keys,
`NEXT_PUBLIC_FACEBOOK_PAGE_URL`, `NEXT_PUBLIC_INSTAGRAM_URL`, shipping rates.

If the Neon Vercel integration is used, connect it to the **GramerBazaar** Neon project only.

## 3. First preview

1. Push the `gramerbazaar-initial` branch → Vercel builds a Preview.
2. Build log should show `[guard-database] OK` and `[migrate] Applying pending migrations…` then
   `Database is up to date.` (88 migrations on an empty database — additive, no resets).
3. Open the preview URL, register an account with `ADMIN_EMAIL`, verify the email, then promote it
   to admin with `npm run db:seed` run locally against the GramerBazaar database (seed also adds
   starter categories/products), or via the Neon SQL editor.

## 4. Production (later, after preview testing)

Add Production env vars, add domain `gramerbazaar.com` (and `www`) under Settings → Domains,
update DNS at the registrar, then merge the tested branch into `main`. Production builds migrate
automatically (`VERCEL_ENV=production`). Re-register OAuth callback URLs on `gramerbazaar.com`.
