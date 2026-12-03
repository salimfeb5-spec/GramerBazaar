# myUSAbazaar — Pre-mobile-app audit (2026-11-24)

Scope: the code in `C:\myUSAbazaar\myUSAbazaar` (Next.js 16 + Prisma, 151 API routes before cleanup, 107 tables, 78 migrations).
Method: static analysis (knip dead-code scan, route reference scan, auth/validation scan of every route), a schema ↔ migrations
comparison (all migrations applied to an empty Postgres, compared column-by-column with `schema.prisma`), and a browser check of
the changed pages on a local copy.

## Where things stand

| Layer | Status | How verified |
|---|---|---|
| Local code (your folder) | Audit fixes saved; deletions need `cleanup-pre-mobile.ps1` (see A) | Typecheck, lint, production build, browser check on a local copy |
| Deployed code | Includes the 23 Nov round (the `/vendor/join` 5-step banner is live). Does **not** include this audit | Public page fetch, 24 Nov |
| Production database | Very likely has migrations through `20261124000000_product_promo_badge` (the live homepage reads `promoBadge` without error). `20261125000000_audit_indexes_and_cleanup` is **not** applied yet | Indirect only |
| Production website | Homepage and `/vendor/join` load normally | Public page fetch only; no checkout or payment tested in production |

## A. Safe files removed

Claude cannot delete files on your computer, so the removals are in **`cleanup-pre-mobile.ps1`** (project root). Run it once:
`powershell -ExecutionPolicy Bypass -File .\cleanup-pre-mobile.ps1`. Tracked files go through `git rm` (recoverable from git history).

| File | Why unused | Removed |
|---|---|---|
| `src/app/api/checkout/paypal/cancel/route.ts` | Old alias of `/api/paypal/cancel-order`; no caller | Script |
| `src/app/api/checkout/paypal/capture/route.ts` | Old alias of `/api/paypal/capture-order`; no caller | Script |
| `src/app/api/auth/verify-email/route.ts` | Email links sign in through the Auth.js `verify-email` provider; no caller | Script |
| `src/app/api/admin/export/[kind]/route.ts` | Replaced by `/api/admin/database/[kind]/export`; no caller (its test removed) | Script |
| `src/app/api/visits/route.ts` | Nothing posts to it; analytics uses `/api/analytics/event` | Script |
| `src/app/api/account/payment-methods/route.ts` | Retired stub (always 410) | Script |
| `src/app/manifest.ts` | Duplicates `public/manifest.webmanifest` (same URL, old green theme color) | Script |
| `src/components/CustomerPaymentMethods.tsx`, `src/components/PayPalCheckoutButtons.tsx`, `src/lib/paypal-sdk-client.ts` | Retired stubs marked "safe to delete"; not imported | Script |
| `src/lib/easypost-shipping.ts`, `src/lib/unit-conversion.ts` | Not imported anywhere (shipping uses `checkout-shipping` / `easypost` / `shipping-calculation`) | Script |
| `test_checkout_logic.js`, `test_live_data.js` | One-off scripts that read the live database with `console.log` | Script |
| 30 root reports (`AUDIT_*.md`, `MULTI_VENDOR_SHIPPING_*.md`, `SHIPPING_*.md/.txt`, `CODE_CHANGES_DETAILED.md`, `CRITICAL_FIX_DOCUMENTATION.md`, `DELIVERABLES_SUMMARY.md`, `DEPLOYMENT_APPROVAL.md`, `IMPLEMENTATION_SUMMARY.md`, `PRODUCTION_*`, `QUICK_REFERENCE.md`, `READY_FOR_TESTING.md`) and `build.log` | Generated 14 Nov, outdated; no secrets found in them | Script |
| `backup-before-migration/` | Full local copy of the project (already ignored by git, lint and typecheck) | Only with `-IncludeBackupFolder` (not in git, cannot be undone) |
| `convertDimension()` in `src/lib/shipping-calculation.ts` | Never called | Yes (saved) |
| `console.log` of auth configuration on every server start (`auth-environment.ts`) | Debug output; problems are still logged as warnings/errors | Yes (saved) |

Kept on purpose: all migrations (every one is already applied to production; never delete applied migrations), `docs/`, `README.md`,
`AGENTS.md` (re-created by `next dev`), tests in `tests/` (one outdated assertion fixed), webhook/cron routes that are called from outside
(Stripe, PayPal, EasyPost, Resend, Meta, Vercel cron), Auth.js `Session`/`VerificationToken` tables (required by the adapter).

Not changed (no effect at runtime): ~44 exported constants/helpers and ~70 exported types that are only used inside their own file.

## B. Problems fixed (saved to your folder)

1. **Vendor saw the whole order total** (`/vendor/orders/[orderId]`): in a multi-seller order the page showed the full order total, which
   reveals other sellers' sales. It now shows "Your items total" (this shop's items only) and no longer loads the order total.
2. **Homepage sent the entire catalog to the browser**: every product (descriptions, variants, ratings) was serialized into the page and the
   rails were picked in the browser. Rails (≤ 8 products each) are now picked on the server; an unused "trending" query was removed and
   category counts use a count query instead of loading every product id. Same rails and order as before.
3. **Database**: migration `20261125000000_audit_indexes_and_cleanup`
   - adds 23 missing indexes on foreign-key columns (cart variants, order emails, support/return messages, social posts/links,
     affiliate attribution, payment reversals, shipping allocations, product moderation);
   - removes the orphan column `VendorPayout.externalPayoutReference` (created by an old migration, never in the schema or code); any
     value it holds is first copied into `payoutTransactionId`.
   After this migration, schema and migrations match exactly (0 differences).
4. **Admin account tools had no way in**: customer/vendor Excel/CSV export and the account profile page (`/admin/database/[userId]`:
   edit, disable, delete, history) existed but nothing linked to them. Added "Download customers/vendors (Excel/CSV)" and "View profile"
   buttons on Admin → Users and Admin → Vendors.
5. **Affiliate attribution window had no settings screen**: the API and the stored setting existed; added a "Attribution window" form
   on Admin → Affiliates (1–90 days, default unchanged).
6. Outdated test fixed (`tests/vendor-stripe-payouts.test.mjs`) and a test for the removed export route dropped.

## C. Remaining problems

| # | Area | Problem | Severity |
|---|---|---|---|
| 1 | Mobile API | No token (Bearer) authentication: every API uses the browser session cookie, and every write API rejects requests without a same-site `Origin` header (CSRF protection). A native app is blocked by design. | Blocker for native app |
| 2 | Mobile API | No JSON read APIs for products, product detail, categories, vendors, search results, customer orders, order detail, reviews. Pages read the database directly. Only cart, notifications, search suggestions and a few utilities are APIs. | Blocker for native app |
| 3 | Mobile API | No API versioning (`/api/v1`) or shared error format; responses are shaped for the website. | High (for native) |
| 4 | Push | Push notifications are Web Push (VAPID) only. Android/iOS apps need FCM/APNs tokens and a device table. | High (for native) |
| 5 | Sign-in | Google blocks its sign-in inside embedded WebViews; a WebView app must open Google/Facebook sign-in in the system browser. | High (for WebView app) |
| 6 | Performance | Search and category pages still load the full catalog and sum all paid order items on every request. Fine at today's size; add paging before roughly 2,000+ products. | Medium |
| 7 | Performance | Product page loads every approved review with no limit; Admin → Vendors lists all vendors without paging. | Low |
| 8 | Database | `PageVisit` table is now unused (its only writer was `/api/visits`). Kept, because dropping it deletes history. Drop later if not needed. | Low |
| 9 | Admin | Admin → Users shows only the newest 100 accounts (no search/paging); a full search/filter backend (`listAccounts`) exists but has no list screen. | Low |
| 10 | Tests | 35–49 tests need a real Postgres and fail in a machine without one; run them against a test database before release. | Low |
| 11 | Unverified | X (Twitter) posting and Stripe bank onboarding were tested only with stand-ins; do one live test each. | Medium |

Checked and found OK: no secrets in code, `.env.example` or the reports; every admin route checks the admin role; every cron route checks
`CRON_SECRET`; every webhook verifies its signature (Stripe, PayPal, EasyPost, Resend/Svix, Meta); customer routes scope by the signed-in
user (addresses, orders, returns, support attachments, wishlist, PayPal cancel/capture with guest tokens); vendor routes scope by the
vendor (orders, packing slip, shipments, products); vendors never receive customer email or phone (order page, packing slip, emails);
uploads are size-limited and checked by file signature (JPG/PNG/WEBP images, MP4 videos); product media for unapproved products is
served only to the owner and admins; large media bytes are never loaded in list queries.

## D–F. Scores

| Score | Value | Basis |
|---|---|---|
| D. Mobile app readiness — native (React Native / Swift / Kotlin) | **45 / 100** | Business logic is solid and server-side, but items C1–C4 must be built first |
| D. Mobile app readiness — WebView/hybrid wrapper of the website | **75 / 100** | Works with today's cookies; needs C5 and native push for a good app |
| E. Launch readiness (website) | **85 / 100** | Features complete and verified locally; pending: deploy this audit, run migration, live X and Stripe-onboarding tests |
| F. Production readiness (website) | **80 / 100** | Production loads normally, but payments, emails and crons were not re-tested in production in this audit |

## Answer

**Is the current codebase clean enough to start Android/iPhone app development? — NO for a native app** (YES only if the app is a WebView wrapper of the website).

The code itself is clean enough. What is missing is an API a phone app can call. Exact blockers:

1. Token authentication for apps (sign-in returns an access + refresh token; APIs accept `Authorization: Bearer`), with the same-origin
   check skipped only for token requests.
2. Versioned read APIs: products (list, filters, paging), product detail, categories, vendors, search, reviews, customer orders and
   order detail, vendor orders.
3. App-safe checkout: an endpoint that returns a Stripe PaymentIntent / PaymentSheet (and PayPal approval link) instead of a web redirect.
4. Native push: register FCM/APNs device tokens and send order/notification pushes to them.

If you choose a WebView wrapper instead, the remaining improvements are optional: open Google/Facebook sign-in in the system browser,
add native push, and handle PayPal pop-ups in the wrapper.
