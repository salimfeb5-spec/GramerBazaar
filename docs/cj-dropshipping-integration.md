# CJ Dropshipping Integration: Operations, Deployment and Admin Guide

Branch: `cj-dropshipping-step1`. This covers Steps 1–9, the complete integration. Status: built and tested against a mock CJ API and real PostgreSQL. Live CJ testing on the Preview deployment is still to do.

## 1. What it does

Customer → GramerBazaar (product page, cart, checkout, payment, emails, tracking) → **CJ, hidden in the backend** → CJ **USA** warehouse → customer.

What the customer sees:
- Seller: "GramerBazaar Official Store".
- Carrier: USPS, UPS, FedEx, DHL or "Standard Shipping".
- Tracking: the carrier's own tracking link. "Standard Shipping" parcels have no link.

The customer never sees CJ: no CJ name, URL, product or order ID, warehouse, image URL or supplier text. These guards are covered by automated tests:
- **Images:** re-hosted.
- **Descriptions:** cleaned.
- **Static audit:** no customer-facing code reads CJ tables, and no customer page contains CJ wording.

| Rule | Where it is enforced |
|---|---|
| USA warehouses only (default) | Import rejects products with no USA stock; "Allow non-USA warehouses" is locked OFF; CJ orders use `fromCountryCode: "US"` |
| Price = (CJ cost + estimated shipping) × 1.40 | `lib/cj/pricing.ts`; markup is editable in Settings; a per-product price override is respected by sync |
| Products belong to the GramerBazaar Official Store | `lib/cj/official-store.ts` |
| No vendor payouts for the Official Store | `lib/cj/payout-guard.ts`, used in both payout allocation paths and in the earnings records |
| CJ order created automatically after payment | Payment hook → queue → `createOrderV2` with `payType: 3` (create only) |
| No automatic payment; an admin approves and pays | Only `payCjOrder` can pay. It is called only from the admin route, and the database also has CHECK constraints for it. No background job can pay |
| Images hosted locally; descriptions cleaned | Step 2 (`images.ts`, `sanitize.ts`) |

## 2. Order lifecycle

```
customer pays (Stripe webhook / PayPal-Venmo capture)
  └─ onOrderPaidForCj(orderId)   database only, never throws, never delays payment
       └─ CjOrder QUEUED + CREATE_ORDER job → worker runs right after the response
            └─ CJ createOrderV2 (payType 3 = create only, isSandbox unless live)
                 └─ CREATED "Awaiting approval" → admins notified with cost and profit
admin: Approve → APPROVED
admin: Pay CJ Order (dialog shows the exact amount) → fresh CJ check (status, cost, wallet balance)
       → confirmOrder → payBalance (single attempt) → PAID
CJ webhook / scheduled sync → getOrderDetail + trackInfo
       → Shipment for the Official Store (existing tracking page and emails) → order SHIPPED
       → DELIVERED → existing delivery workflow starts the return window
```

Safety behaviour:
- **Lost response on create:** the retry gets `ORDER_CODE_EXIST` and adopts the existing CJ order, so there is never a duplicate.
- **Lost response on pay:** the order becomes `PAY_UNCONFIRMED` and is never paid again automatically. **Resync** checks CJ's status and moves it to PAID, or back to APPROVED.
- **CJ refuses the payment:** the order goes back to APPROVED. Nothing is paid.
- **CJ cost changed since approval:** the order needs approval again.
- **Cost is higher than what the customer paid:** payment is blocked unless "pay anyway" is ticked.
- **Customer refunded or cancelled:** payment is blocked, and the order is flagged "Needs attention" with a prompt to cancel it.
- **Bad address or an unlinked variant:** the order is flagged "Needs attention" (no retry loop). After the fix, use **Retry**.
- **Mixed carts:** only CJ lines go to CJ. Local-vendor items are unchanged.

## 3. Admin Center (`/admin/cj`, ADMIN role only)

| Page | Contents |
|---|---|
| Dashboard `/admin/cj` | Connection status and health; sandbox/LIVE mode; last scheduled sync; last webhook; job counts; alerts; orders by status; 30-day profit; catalog stats; **Emergency Disable Switch**; **Manual controls**; webhook registration; error, sync and import logs |
| Orders `/admin/cj/orders` | Filters: awaiting approval, ready to pay, failed / needs attention, queued, paid, shipped, delivered, cancelled, all. Search. Columns: order number, customer, CJ order ID, products, customer paid, CJ cost, estimated profit, status, tracking. Actions: **Approve · Pay CJ Order · Resync · Retry · Cancel** |
| Order detail `/admin/cj/orders/[id]` | Costs (products and shipping), profit, address, lines sent to CJ, customer-facing tracking vs raw CJ tracking, timeline, jobs, audit log |
| Products, Find & import | Step 2: search, import, single and bulk import, Sync Stock, Sync Prices, Sync Product Details, price editor |
| Profit reports `/admin/cj/reports` | Date range; revenue, CJ cost, gross profit, margin, loss orders, unpaid exposure; by day; orders refunded after CJ was paid; **CSV export** |
| Jobs & sync `/admin/cj/jobs` | Queue counts, last worker / cron / webhook run, **Manual controls**, failed jobs with **Retry / Cancel**, queued jobs, recently finished jobs |
| Logs `/admin/cj/logs` | Filter by level (**Error logs**) and type (Audit, Order, Payment, Tracking, Webhook, Job, Cron, Inventory, Product, Import, Auth, Settings); shows who did what |
| Settings `/admin/cj/settings` | API key (write-only), Connect, Test Connection, Disconnect, enable module, markup |

## 4. API routes

Admin routes require an ADMIN session. Mutations also go through the existing CSRF/origin and rate-limit guard.

| Route | Purpose |
|---|---|
| `POST/DELETE /api/admin/cj/connection` · `POST /api/admin/cj/connection/test` · `PATCH /api/admin/cj/settings` | Step 1 |
| `GET /api/admin/cj/catalog/search` · `GET /api/admin/cj/catalog/categories` · `GET /api/admin/cj/catalog/[pid]` · `POST /api/admin/cj/import` · `POST /api/admin/cj/sync` · `PATCH /api/admin/cj/products/[productId]` | Step 2 |
| `POST /api/admin/cj/orders/[id]` `{action: approve \| pay \| cancel \| resync \| retry}` | Order actions. **This is the only route that can spend CJ wallet money** (`pay`, which needs `confirmAmount`) |
| `POST /api/admin/cj/queue` `{action: run \| sync-orders \| sync-stock \| sync-prices \| sync-details \| refresh-token \| retry-failed-orders \| retry-dead-jobs}` | Manual controls |
| `POST /api/admin/cj/jobs/[id]` `{action: retry \| cancel}` | Job retry / cancel |
| `POST /api/admin/cj/emergency` `{stop, reason?, pauseSales?}` | Emergency Disable Switch |
| `POST /api/admin/cj/webhooks/register` | Registers product, stock, order and logistics webhooks with CJ |
| `GET /api/admin/cj/reports/export?from&to&sandbox` | Profit CSV |
| `POST /api/cj/webhook` | Public, for CJ. Verifies the signature (`sign` = Base64 HMAC-SHA256 with openId), de-duplicates, queues jobs, answers 200 quickly |
| `GET /api/cron/cj-sync` | Scheduled sync (Bearer `CRON_SECRET`) |

## 5. Scheduled jobs and the background queue

- **Vercel cron:** `/api/cron/cj-sync` daily at 07:30 UTC (`vercel.json`). It is listed under Admin → Payments health → cron jobs.
  - Optional: on Vercel Hobby crons run only daily. For fresher tracking, an external scheduler can call the same URL hourly with `Authorization: Bearer <CRON_SECRET>`.
- **Each scheduled run:**
  1. Records the run.
  2. Queues paid orders that are missing a CJ order (last 14 days) and re-queues orders stuck in "creating".
  3. If CJ is running, queues: token refresh, order status and tracking sync for all open orders, stock sync and price sync for all products, and product-details sync on Sundays.
  4. Runs the queue for up to 4 minutes.
  5. Prunes finished jobs older than 30 days and webhook ids older than 30 days.
  6. Sends admins a notification if any health alert is active.
- **Other triggers:**
  - The payment hook: CREATE_ORDER.
  - CJ webhooks: SYNC_ORDER and SYNC_PRODUCT.
  - Manual controls.
  - The webhook and payment triggers run the queue for about 25 s after responding.
- **Queue (`CjJob`):**
  - One open job per dedupe key.
  - One worker at a time across all servers (lease), and CJ calls are throttled to 1 per second.
  - A job whose worker crashed is picked up again.
  - Failures retry with exponential backoff (1, 2, 4 … minutes, up to 6 hours).
  - After 5 failed attempts, or a permanent error, a job becomes **Failed**: admins are notified and can retry it.
- **Job types:** `CREATE_ORDER`, `SYNC_ORDER`, `SYNC_OPEN_ORDERS`, `SYNC_STOCK`, `SYNC_PRICE`, `SYNC_DETAILS`, `SYNC_PRODUCT`, `REFRESH_TOKEN`. There is no payment job.

**Health alerts:**
- Orders waiting more than 24 hours for approval or payment.
- Payments unconfirmed.
- Orders needing attention.
- Orders paid but not shipped after 5 days.
- Failed jobs.
- Emergency stop on.
- Module enabled but not connected.
- Refresh token expiring within 14 days.

## 6. Database changes

All changes are additive and touch CJ tables only. Every migration is idempotent (safe to re-run).

| Migration | Changes |
|---|---|
| `20261129000000_cj_dropshipping` (Step 1) | New tables `CjConnection`, `CjProductLink`, `CjVariantLink`, `CjOrder`, `CjLog`, `CjWebhookEvent`; CHECK constraints |
| `20261130000000_cj_product_import` (Step 2) | Product and variant link columns; unique CJ SKU and variant SKU |
| `20261201000000_cj_orders_jobs` (Steps 3–6) | `CjConnection`: emergency stop, worker lease, last cron / webhook / worker times. `CjOrder`: cost breakdown, estimate, shipment order ID, lines, raw tracking, shipped/delivered/pay timestamps, attention reason, extended status list. `CjProductLink.salesPaused`. New table `CjJob` with a partial unique index (one open job per key). Money CHECKs: `payStartedAt` requires `approvedAt`; `paidAt` requires `paidById` |

Existing tables are unchanged. CJ tracking writes the normal `Shipment` row for the Official Store vendor, just as a local vendor's shipment would.

## 7. Changes to existing code (all minimal)

| File | Change |
|---|---|
| `src/app/api/stripe/webhook/route.ts` | 2 imports; payout query excludes the Official Store; `await onOrderPaidForCj(orderId)` as the last step (never throws) |
| `src/lib/order-payment-completion.ts` (PayPal/Venmo) | Same as the Stripe webhook |
| `src/lib/payout-management.ts` | 1 import; earnings records exclude the Official Store |
| `src/lib/cron-health.ts` | Registers the `cj-sync` cron |
| `vercel.json` | Adds the `/api/cron/cj-sync` cron |
| `src/components/PortalNavigation.tsx` (Step 1) | "CJ Dropshipping" admin link |
| `src/app/admin/products/page.tsx` (Step 2) | "Source: CJ Dropshipping / Local Vendor" badge (admin only) |

Checkout, cart, the Stripe/PayPal payment logic, shipping calculation and the vendor system are not changed. Local vendors' orders and payouts are unchanged (covered by tests).

## 8. Environment variables

| Variable | Where | Value |
|---|---|---|
| `CJ_TOKEN_ENCRYPTION_KEY` | Preview **and** Production (different keys) | 32 random bytes, base64: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `CJ_ORDER_SANDBOX` | Production only, at go-live | `false` creates real CJ orders. Unset or `true` means sandbox, so Preview always stays sandbox |
| `CJ_INTEGRATION_ENABLED` | Optional, any environment | `false` turns the whole module off (server kill switch) |
| `CJ_WEBHOOK_BASE_URL` | Production (optional) | `https://gramerbazaar.com`. Defaults to `NEXT_PUBLIC_SITE_URL` |
| `CRON_SECRET` | Already set | Used by `/api/cron/cj-sync` |
| `MIGRATE_ON_BUILD=true` + Neon test-branch `DATABASE_URL` | **Preview only** | So Preview runs the migrations on the test database |
| `EASYPOST_API_KEY` | Already set (optional) | When set, CJ parcels with a USPS/UPS/FedEx/DHL number also get EasyPost tracking events |

## 9. Deployment checklist

**A. Preview, test environment (now):**
1. Vercel → Settings → Environment Variables, scope **Preview** only:
   - `DATABASE_URL` = a Neon **test branch**
   - `MIGRATE_ON_BUILD=true`
   - `CJ_TOKEN_ENCRYPTION_KEY`
2. Redeploy the `cj-dropshipping-step1` preview. The build log must show the 3 CJ migrations applied.
3. Sign in as admin on the preview → CJ Integration → Settings:
   - paste the CJ API key → Connect → **Test Connection** → enable the module.
4. Find & import: import 2 USA-warehouse products. Open them as a customer: check the price, images and description, and that nothing mentions CJ.
5. Place a test order on the preview with Stripe test mode. In CJ Integration → Orders it must appear as **Awaiting approval** (sandbox). Then Approve → Pay (sandbox, simulated) → Resync.
6. Register webhooks. This only works if Preview deployment protection allows CJ to reach `/api/cj/webhook`. Otherwise skip it: the scheduled sync and Resync cover tracking.
7. Test the Emergency stop ON and OFF.
8. Check Jobs & sync and Logs for errors.

**B. Production (after final review):**
1. Merge `cj-dropshipping-step1` → `main`. The production build runs `prisma migrate deploy`, which only adds CJ tables and columns.
2. Production environment variables: `CJ_TOKEN_ENCRYPTION_KEY` (a new key), `CJ_WEBHOOK_BASE_URL=https://gramerbazaar.com`. **Do not** set `CJ_ORDER_SANDBOX=false` yet.
3. Admin → CJ → Settings: paste the API key, Connect, Test Connection, enable. Register webhooks.
4. Import a first small set of products. Optional first live test while still in sandbox: one internal order, approve, pay (simulated).
5. Go live: set `CJ_ORDER_SANDBOX=false` on Production and redeploy. Place one real low-cost order, approve and pay it (real money, your decision). Confirm tracking reaches the customer page.
6. Watch the dashboard alerts daily during the first week.

## 10. Rollback plan

| Situation | Action | Effect |
|---|---|---|
| Something looks wrong, need to stop now | Dashboard → **Emergency stop** (optionally "also take CJ products off sale") | Within seconds: no CJ calls, no payments, queue paused. Checkout keeps working; paid orders queue and wait. Turning it OFF resumes everything |
| Disable without logging in | Vercel env `CJ_INTEGRATION_ENABLED=false` → redeploy | Module off everywhere, including the webhook and cron |
| Bad release | Vercel → Deployments → promote the previous deployment (instant) | The previous code ignores the new CJ columns and tables. Tested: Step 2 code works on the new schema |
| Remove the feature completely | Revert the merge commit on `main` | CJ tables stay in the database (harmless, unused). No down-migration is needed or recommended, because the CJ order and cost history should be kept |
| Stop selling CJ products only | Emergency stop with "take CJ products off sale", or hide products in Admin → Products | Products hidden; orders already paid still need fulfilment in CJ |

Payment code changes are fail-safe: if the CJ hook fails, payment still completes and the scheduled sync picks the order up.

## 11. Admin guide (daily operations)

1. **Every day:** open **CJ Integration** and check the alerts.
2. **Orders → Awaiting approval:** check the customer paid amount, CJ cost and profit, then **Approve**.
3. **Ready to pay:** click **Pay CJ Order**. The dialog shows the exact amount; confirm it.
   - Keep the CJ wallet funded: payment is refused if the balance is too low.
   - Sandbox orders are simulated.
4. **Failed / needs attention:** read the reason, then:
   - *Address missing / variant not linked:* fix the order address or relink the product, then **Retry**.
   - *Payment unconfirmed:* **Resync**. Never pay again until Resync shows the result.
   - *Customer refunded:* **Cancel** the CJ order. If it was already paid, cancel it inside CJ and request a CJ refund.
   - *CJ cancelled a paid order:* check the CJ wallet refund and decide on the customer refund.
   - *Cost changed / loss:* the order goes back to approval. Decide whether to pay anyway or cancel and refund the customer.
5. **Customer refunds** are never automatic. Use the existing order refund tools.
6. **Jobs & sync:**
   - **Run queue now** processes pending work.
   - **Retry failed jobs** retries jobs that failed.
   - The sync buttons force inventory, price, details or order sync.
7. **Profit reports:** choose the period → **Export CSV** for accounting. Profit is gross: payment-processor fees are not deducted.
8. **Prices:** the markup is set in Settings. A manual price override on a product (Products page) is kept until you reset it.

## 12. Tests

All CJ tests: `npx tsx --test src/lib/cj/*.test.ts`. The integration suites need these environment variables:
- `CJ_TEST_DATABASE_URL`: a fresh migrated database.
- `CJ_TEST_ADMIN_URL`: a Postgres URL that may create databases.

| Suite | What it proves |
|---|---|
| Unit (47): auth, client, crypto, log redaction, pricing, sanitize, mapper, images, carriers, webhook signature, reports/CSV, backoff, sandbox default | Building blocks |
| **Security audit** (7) | No CJ code or tables in customer-facing code and no CJ wording on customer pages; every admin route and page requires ADMIN; mutations are CSRF-protected; webhook and cron are authenticated; only one function can pay, with a single attempt, only from the admin route, and never from a job; the payout guard and hook are present |
| Import integration (5) | Search, single and bulk import, duplicates, USA filter, sync |
| **Fulfillment end-to-end** (15) | Paid mixed cart → CJ order unpaid → approval required → exact-amount pay → shipped with USPS last-mile number, no CJ text → delivered → return window; Standard Shipping without a link; lost create response (no duplicate); lost pay response (no double pay); refused pay; loss guard; refund → cancel; bad address → retry; queue dedupe, backoff, failed jobs, lease, crash recovery; webhooks (signature, idempotency); emergency stop; profit report; payout exclusion |
| **Upgrade** (3) | Step 1–2 data survives the migration; money CHECKs enforced by the database; old code works on the new schema (rollback) |
| Repo regression | No new failures (the same pre-existing failures that need the Prisma engine, which is not available in this workspace) |

## 13. Remaining risks and limitations

1. **Not yet run against the live CJ API.** The mock follows CJ's documented formats, but CJ's real webhook payload fields are partly undocumented. Webhooks are therefore used only as hints, and the order detail is always re-read from the API. The first preview test (section 9A) must confirm:
   - create (payType 3), confirm, pay and order detail;
   - trackInfo field names.
2. **CJ payment flow:** confirm then `payBalance`, with `payBalanceV2` only when CJ asks for the parent-order call. This has to be verified in sandbox. If CJ needs the add-to-cart steps for payType-3 orders, `payCjOrder` gets one more call; it fails safely (the order goes back to Approved).
3. **Freshness on Vercel Hobby:** crons run daily, so tracking and stock depend on webhooks between runs. CJ does not retry webhooks and auto-closes a subscription after repeated failures. Use an external hourly call to `/api/cron/cj-sync`, or re-register webhooks if they stop.
4. **Shipping is estimated at import.** If CJ postage rises, margin shrinks until the next price sync. The pay dialog shows the real CJ cost and blocks losses unless confirmed.
5. **Returns and refunds with CJ are manual** (inside CJ). Customer refunds use the existing tools. Customer returns of CJ items may record a recovery balance on the Official Store's wallet; no payout is ever made from it.
6. **Preview deployment protection** may block CJ webhooks to the preview URL. Use Resync and the cron while testing.
7. **CJ's 1-request-per-second limit:** full syncs take about 2–3 s per product. Large catalogs are processed across several runs (cursor-based).
8. **Admin analytics:** Official Store revenue appears as vendor earnings in the generic marketplace analytics, because `vendorPrice` equals the price. Use **CJ Profit reports** for the real CJ margin.
