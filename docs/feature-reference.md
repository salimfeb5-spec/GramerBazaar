# GramerBazaar

A multi-vendor marketplace built with Next.js, TypeScript, PostgreSQL, Prisma, and Tailwind CSS, with seller profiles for the USA, Bangladesh, India, Pakistan, Canada, and the UK.

## Features

- Responsive marketplace storefront with a five-slide managed hero carousel, featured products, trending finds, popular categories, featured vendors, customer reviews, catalog search, natural-language AI recommendations, account-isolated customer carts, and a separate guest cart.
- Customer, vendor, and administrator authentication with email/password, Google, and Facebook sign-in; email verification and password recovery use configurable SMTP delivery.
- Customer dashboard with editable personal details, private profile picture, default delivery address, password and verified-email changes, orders, wishlist, and notifications. Vendors can edit their account contact profile and shop location from the seller dashboard. An approved vendor's uploaded profile picture is also displayed publicly as the shop logo.
- Vendor dashboard for product management (up to seven JPG/JPEG/PNG/WEBP images, mobile camera/gallery upload, drag-and-drop, image reordering and lightweight crop/rotate/brightness/contrast editing; one optional MP4 video up to 10 MB), up to 50 variants across up to five customizable option types with independent inventory, optional variant SKUs and price adjustments, approval-aware product editing, product SKUs and shipping dimensions, ACTIVE/SOLD/DRAFT listings, orders, packing slips, earnings, analytics, and Stripe payout onboarding.
- Vendors can save affiliate participation preferences and a commission percentage, defaulting to off. Affiliate links count requests (including bots). A qualifying click sets a signed, HTTP-only first-party attribution cookie. The last qualifying click is matched to the linked product or shop's opted-in items at checkout; attribution records snapshot the vendor percentage. The default click window is 30 days; an administrator can change the window for new clicks using `PATCH /api/admin/affiliate-attribution` with `{"windowDays": 30}` (1–90 days). Existing cookies retain their original expiry. Self-attribution, inactive affiliates, and nonparticipating vendors are excluded. Qualifying new Stripe orders accrue earnings. Affiliate migrations have not been applied automatically.
- The vendor affiliate settings page illustrates the vendor-funded model on a $100 sale with a 5% marketplace fee. Actual existing product fees may differ because prices and marketplace commissions have not been changed.
- New Stripe orders created after the affiliate accounting migration snapshot participation at checkout. On successful payment, attributed items accrue vendor-funded affiliate earnings into a pending wallet and ledger in the same transaction as the paid transition. Existing orders are not backfilled; cash-on-delivery does not accrue through the Stripe payment path.
- Affiliate payouts (migration `20261111060000_affiliate_payouts`, not applied automatically): approved earnings (after delivery, the 7-day hold and the return window, with no open refund, return or dispute) are claimed into an `AffiliatePayout` and sent as a Stripe Connect transfer from the platform balance (no `source_transaction`) to the affiliate's onboarded account, using the idempotency key `affiliate-payout-<id>` and `transfer_group` `affiliate_payout_<id>`. The minimum payout is $1.00 after refund recovery; a smaller net waits for more earnings, and a payout fully offset by recovery settles without a transfer. Refunds after payout add to the recovery balance, which is deducted from the next payout; a refund during processing is carried the same way. Timeouts and unknown outcomes keep the payout PROCESSING and are retried by looking up the transfer by group before creating one; duplicate or mismatched transfers hold the affiliate's payouts for admin review. After the 23-hour idempotency window with no transfer found, the earnings are released and a new payout is created. A fully reversed transfer (`transfer.reversed`) returns earnings to approved, writes negative PAYOUT_REVERSAL ledger entries and holds payouts. Payouts run automatically from the order-hold cron only when `AFFILIATE_AUTO_PAYOUTS=true`; admins can use `/admin/affiliate-payouts` to pay, retry, resolve from Stripe, release holds and view the live wallet/ledger/Stripe reconciliation. Live Stripe transfers have not been exercised; test in Stripe test mode before enabling.
- Return-case refunds can reserve three proportional shares for an existing affiliate earning and record its negative affiliate ledger entry and wallet recovery transactionally. Delivery-dispute refunds snapshot affiliate reversals and settle them idempotently; if another refund already exists for an order with affiliate earnings, administrator reconciliation is required before issuing a full delivery-dispute refund.
- Lost Stripe charge disputes on orders marked for affiliate accounting reverse affiliate earnings in proportion to the disputed order amount, using integer-cent allocation and idempotent ledger entries. Historical orders without the marker are unchanged. Refunds or other charge disputes overlapping a lost dispute require administrator reconciliation rather than an automatic second reversal.
- The order-holds job can approve existing pending affiliate earnings after accepted delivery and the seven-day return hold, subject to return and dispute checks. Earnings for orders with lost Stripe charge disputes remain pending for administrator reconciliation. Approval updates the wallet and ledger atomically, but does not send an affiliate transfer.
- Affiliates can view and export their attributed gross product sales for paid and fully refunded orders. Gross sales are grouped by order currency, include items before refunds, and are not affiliate commissions, wallet balances or payout eligibility.
- After the affiliate payout-account migration, active verified affiliates can connect a separate Stripe Express account and refresh its status. Connecting an account does not send transfers; affiliate payouts remain unimplemented. Use the normal migration process; no production migration is applied automatically.
- After the affiliate click-events migration, participating clicks are stored with their affiliate, link, timestamp and expiration and are linked to subsequent qualifying order-item attributions. No IP address or browser identifier is stored in these events. Cookies issued before this migration can still attribute orders but have no associated click event. Apply migrations through the normal deployment process; they are not run automatically.
- Vendor product SKUs are generated automatically: two ASCII vendor-name letters (padded with `X` if necessary), the UTC month and day, and a five-digit sequence. The sequence is shared by matching prefixes across years, skips existing SKUs, and fails explicitly if exhausted. Existing nonempty SKUs are retained; the SKU migration backfills missing codes and briefly locks the product table, so schedule it appropriately. Vendors cannot set or edit SKUs.
- Registration, profiles, saved addresses, and checkout provide searchable country-specific regions for the United States, Bangladesh, India, Pakistan, Canada, the United Kingdom, and Australia; Bangladesh also offers districts. Checkout saves a separate billing-address snapshot when requested.
- Existing product reviews remain visible after migration; new product reviews require admin approval. Review uploads use authenticated Cloudinary assets and accept up to four JPG, PNG, WEBP, MP4, or MOV files totaling at most 4 MB per review. Configure `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` on the server before enabling uploads. The server-side Cloudinary SDK signs uploads and delivery URLs; signed links can be shared and do not expire. Administrators can remove media from the review approvals page.
- Customers become VIP after five paid, delivered orders without successful refunds. VIP status is permanent once granted; the migration backfills qualifying customers and delivery processing and the existing scheduled job grant it thereafter. No automatic VIP discount is configured.
- Customer marketing preferences are separate from transactional emails. New accounts default to marketing enabled and password registration allows opting out; existing accounts default to opted out when the migration runs. Customers can change their choice from their account. The signed unsubscribe endpoint and preference change log are in place. Conversion analytics and the other campaigns are not implemented, and the admin activation gate prevents marketing sends.
- Admins can save proposed campaign schedules and limits on the marketing settings page. The cart worker uses these settings, but automation cannot be enabled through the admin API until the complete workflow is verified.
- The marketing sender uses Resend (`RESEND_API_KEY` and `MARKETING_EMAIL_FROM`); transactional emails continue to use SMTP. An accepted email ID is not a delivery confirmation. Resend idempotency keys expire after 24 hours, so ambiguous sends must not be blindly retried beyond that window.
- A Resend webhook endpoint at `/api/marketing/resend-webhook` verifies signed raw requests using `RESEND_WEBHOOK_SECRET`. After the additive delivery-events migration, it records delivered, opened, clicked, bounced and complained events for tagged marketing messages and deduplicates retries. Bounces and complaints disable marketing for the matching current customer email, not transactional messages. The admin page shows unique-message delivery counts; email opens and clicks are estimates affected by privacy tools and scanners. Resend contact unsubscribe events and campaign-level unsubscribe attribution are not implemented. Do not configure production or deploy until the worker and attribution are complete.
- Cart revisions and an authenticated marketing cron can schedule and process abandoned-cart reminders through Resend, but the admin activation gate remains in place until the complete automation workflow is verified. The processor checks opt-in, account status, cart revision and rolling limits; it retries explicit Resend rate limits and marks ambiguous or interrupted sends for manual reconciliation. Cart changes create stable revisions, and Stripe payment marks only the matching checkout revision recovered; existing carts are tracked after their next save. Cash-on-delivery orders are not marked recovered by this path. Click-to-order and revenue attribution, other campaigns and complete end-to-end testing are not implemented.
- Vendor product forms offer a shipping scratchpad and links to carrier rate tools. Values are not sent to carriers automatically and do not change checkout charges.
- Vendors can disclose whether shipping is included on product listings. This is informational only and does not change checkout, orders, or payments.
- Visitors can opt in to anonymous first-party analytics and change that choice on the Cookie Policy page. Only an anonymous browser identifier, route pattern, and visit time are stored; query strings and dynamic record IDs are excluded. The admin analytics page reports distinct browsers over UTC calendar days, Monday-start weeks, months, and all time, plus page visits. Declining stops future tracking and removes the browser identifier; previously recorded anonymous visits remain.
- Review marketplace policy text and operational contact details with qualified counsel and business owners before launch.
- The product image editor can create a high-quality browser-resized image, up to 3840 pixels on its longest edge subject to pixel and 5 MB upload limits. Resizing cannot reconstruct missing detail; existing product images must be re-uploaded to edit them.
- The header theme toggle saves a guest preference in browser storage and signed-in preferences to the account. Guests and accounts have separate preferences.
- Admin tools for users, sellers, orders, product approval, commissions, analytics, homepage features, and hero slide content, images, ordering, and visibility. Admin user/vendor profile views include account contact details and saved addresses; these contact fields are not shown on public storefronts.
- PostgreSQL/Prisma marketplace data model for customers, vendors, catalog and variant inventory, customer-owned carts, reviews, notifications, addresses, wishlists, orders, shipments, commissions, payouts, and account tokens.
- Cash-on-delivery checkout and Stripe Checkout with Stripe Connect transfers, webhook verification, and a configurable marketplace commission. Stripe-paid vendor earnings are held until delivery acceptance, the 48-hour delivery-dispute period, and the seven-day return window pass.
- Delivered-order return and replacement requests with evidence, customer/vendor case messages, tracking, review actions, Stripe refunds, commission reversals, payout-transfer reversals, audit history, and financial ledger entries. Customer, vendor, and admin workspaces provide case management and refund/reconciliation summaries.
- Return refunds allocate the refund between the original vendor earnings and marketplace commission proportionally, using cumulative cent rounding across an order item. Previously saved refund allocations remain unchanged; inconsistent historical allocations require administrator reconciliation. Customer-fault refund limits still apply, but the legacy retained-percentage settings do not determine the new allocation.
- Order delivery confirmation and automatic payout workflow: sellers save carrier and tracking details, customers can confirm or report a delivery issue within 48 hours, and a scheduled job releases eligible Stripe Connect transfers only after the seven-day return window and all open cases have cleared.
- A4 vendor packing sheets with customer/order details, print support, and downloadable PDF output.
- Same-origin protection and database-backed rate limiting for write APIs and public search/auth endpoints.
- USD price formatting shared across customer, vendor, and admin experiences.
- Official logo and scalable, light/dark-aware SVG wordmark. See [docs/branding-guide.md](docs/branding-guide.md) for asset locations and brand configuration.

## Getting started

1. Install Node.js 20.9 or newer and PostgreSQL 15 or newer.
2. Copy `.env.example` to `.env`. Set `DATABASE_URL`, `AUTH_SECRET` (or legacy `NEXTAUTH_SECRET`), and `NEXTAUTH_URL`. Keep `AUTH_TRUST_HOST=true` only when requests reach the app through a trusted host or reverse proxy. Local development generates a temporary in-memory Auth.js secret when neither secret is set; set a stable secret to preserve sessions across restarts. Production requires a configured secret.
   For production, set `NEXT_PUBLIC_SITE_URL=https://gramerbazaar.com` at build and runtime and set `NEXTAUTH_URL` to the public authentication origin. SEO URLs default to the canonical production origin if `NEXT_PUBLIC_SITE_URL` is unset; a conflicting production build value causes an error. Next.js inlines this public variable at build time, so rebuild when changing it. For local development, leave `NEXT_PUBLIC_SITE_URL` empty to use `NEXTAUTH_URL`. Crawlers may access approved, active product media via `/api/products/*/media/`; the media endpoint continues to enforce its own visibility checks, and other API paths remain disallowed in robots.txt.
3. Configure Google/Facebook OAuth credentials to enable social sign-in. Password registration creates an account even if SMTP is unavailable, but password sign-in requires email verification. Configure SMTP for verification and password recovery; if delivery fails, customers must request another link or contact support before signing in. Set either `OPENAI_API_KEY` (optionally `OPENAI_MODEL`, default `gpt-4o-mini`) or all Azure variables (`AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT`, and `AZURE_OPENAI_API_VERSION`) to enable the AI shopping assistant.
   The registration waiting page checks verification using a signed, HTTP-only cookie valid for 24 hours. If verification happens on another device, the customer must sign in separately on the original device.
4. To enable card checkout and vendor transfers, configure `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. Set `MARKETPLACE_COMMISSION_RATE` to a number from 0 to 50; it defaults to 5%. Set a strong `CRON_SECRET` for scheduled order-hold processing. Without Stripe credentials, cash on delivery remains available; COD payment collection and payout release are not automated by the Stripe workflow.
5. Install and initialize the database, then start the app:

   ```sh
   npm install
   npx prisma generate
   npx prisma migrate dev
   npm run db:seed
   npm run dev
   ```

6. Open [http://localhost:3000](http://localhost:3000).
7. Set `ADMIN_EMAIL` in `.env` to a verified account email and run `npm run db:seed` again to grant it administrator access.

The seed does not create user accounts. Register and verify an account before granting administrator access, and use an isolated database for development and testing.

## Environment variables

See `.env.example` for the complete list. OAuth, SMTP, AI search, and Stripe are only enabled when their credentials are present. `CRON_SECRET` is required for `/api/cron/process-order-holds`; Vercel Cron runs this route every 15 minutes using its `Authorization: Bearer <CRON_SECRET>` header. On another host, configure a scheduler to make the same authenticated GET request at least every 15 minutes. Never commit `.env` or expose server secrets to client code.

`AI_PROVIDER` selects the default AI provider (`openai` or `azure-openai`); administrators can override it at `/admin/ai`. Provider API keys are never stored in the database. AI-powered natural language search, recommendations, similar finds, comparisons, gifts, category suggestions, and AI-mode smart autocomplete use the selected provider. If credentials are absent, customers receive a friendly unavailable message while administrators see provider setup status.

Product images are validated and stored with their records; profile pictures accept JPG, PNG, or WEBP up to 5 MB. Optional product video uploads require `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`; videos are uploaded directly to Cloudinary and verified by the server before being attached. Review-media uploads use the same Cloudinary credentials. Packing-slip PDFs and homepage slides need no additional environment variables. Customer carts are stored per authenticated customer; guest carts use separate browser storage and are not merged on login. Variant inventory, attributes, SKUs and price adjustments are stored per combination. Editing a product submits it for admin approval again. Apply all pending migrations before using these features. The admin hero slider starts with five seeded slides, rotates every five seconds, and can be edited at `/admin/homepage`. Vendors can print order sheets in A4 layout or download a generated PDF from their order details.

Deploy pending Prisma migrations with `npx prisma migrate deploy` against the intended database before starting the new application version. The shipping disclosure, saved themes, and visitor analytics require the `20261106120000_shipping_theme_visits` migration; existing products default to shipping included.

Vendor dashboards are at `/vendor`, product creation is isolated at `/vendor/products/new`, and vendor/customer profile settings are at `/vendor/profile` and `/account/profile`. The role-aware header shows a profile image/name menu and an unread notification badge. Viewing the notification list marks the visible notifications as read and updates the badge without reloading. New-order notifications link to vendor-scoped order details and a printable shipping-label preview. Shipping labels show the order number and vendor SKUs with dynamically generated QR codes, sender/receiver addresses, and a centered marketplace logo; they omit courier tracking and barcode placeholders. Labels support A4, Letter, and 4x6 sizes, with printer selection in the browser's print dialog. Order notifications are stored per user and categorized by type. Cash-on-delivery orders send a customer confirmation email and notify vendors at placement; card orders send the customer confirmation and vendor notices after Stripe confirms payment. Customer confirmations include order number, customer, items/quantities, total, shipping address, and a 5–7 business-day estimated delivery window. Vendor order emails and customer confirmations use unique delivery records; failed sends are logged in `OrderEmailActivity` and retried by the scheduled job. SMTP must be configured for email delivery.

To test Stripe webhooks locally, forward Stripe events to `http://localhost:3000/api/stripe/webhook` and set `STRIPE_WEBHOOK_SECRET` to the signing secret for that listener. Vendor accounts must be approved and complete Stripe Connect onboarding before their products can be purchased with Stripe Checkout. Run the authenticated scheduled route locally with `curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/process-order-holds` to exercise delivery-timeout and payout processing in Stripe test mode.

## Routes

- `/` — storefront discovery
- `/search` — catalog search and category filters
- `/products/[slug]` and `/vendors/[slug]` — product and seller storefronts
- `/login`, `/register`, `/vendor/register`, `/forgot-password`, `/verify-email`, and `/reset-password` — account flows
- `/account`, `/account/profile`, `/account/notifications`, `/account/addresses`, `/account/wishlist`, `/account/returns`, and `/orders` — customer dashboard, notifications, profile settings, and Return Center
- `/vendor` — vendor overview
- `/vendor/products/new`, `/vendor/products`, `/vendor/products/[productId]/edit`, `/vendor/profile`, `/vendor/notifications`, `/vendor/orders`, `/vendor/orders/[orderId]`, `/vendor/orders/[orderId]/label`, `/vendor/orders/[orderId]/packing-slip`, `/vendor/returns`, `/vendor/earnings`, `/vendor/analytics`, and `/vendor/shipping` — vendor dashboard pages
- `/admin/login`, `/admin`, and `/admin/profile` — administrator sign-in, overview, and profile
- `/admin/users`, `/admin/vendors`, `/admin/orders`, `/admin/returns`, `/admin/products`, `/admin/commissions`, `/admin/analytics`, `/admin/homepage`, and `/admin/ai` — marketplace administration
- `/cart` and `/checkout` — cart and checkout
- `/api/stripe/webhook` — signed Stripe webhook endpoint
- `/api/cron/process-order-holds` — authenticated delivery-acceptance, held-payout, and customer/vendor order-email retry job
- `/sitemap.xml` and `/robots.txt` — search engine discovery

## Currency and marketplace commission

Prices are displayed as U.S. dollars (for example, `$1,250.00`) using the shared formatter in `src/lib/currency.ts`. New product and order currency codes default to `USD`; the currency migration updates existing records' currency codes. It does not convert numeric prices or apply an exchange rate, so verify your catalog values before switching an existing deployment.

The default marketplace commission is 5% of vendor product subtotals when no vendor price is set. If a vendor price is set, the vendor receives that amount and the difference from the customer price is the marketplace fee instead. Administrators can update the global rate in Admin > Marketplace settings; the amounts used for each order are stored on its order items so later changes do not rewrite existing earnings. Customers are not charged delivery fees; vendors cover their shipping and fulfillment costs. The order shipping field remains available for future carrier-label workflows, while new checkouts record it as zero. Stripe vendor transfers are created after verified payment webhooks and the release gate described below. Stripe Connect onboarding and payouts depend on Stripe's current country and account eligibility; country support in seller profiles does not guarantee Stripe availability in every region.

The seller tools migration adds product status, SKU/barcode and shipping/cost metadata, seller country/address, and international order address and notes. Apply migrations with `npx prisma migrate deploy` in production (or `npx prisma migrate dev` locally) before using these features.

The product-variant migration adds per-combination inventory and stores the selected variant on order items. The product media, variants, and password-session migration adds flexible option attributes, optional variant SKUs and price adjustments, Cloudinary video metadata, and password-session invalidation. The customer-cart migration adds customer-owned cart rows. Apply all relevant migrations before deploying the related vendor product, checkout, media, password recovery, or cart features.

The return workflow migrations add case/evidence/message/audit records, Stripe refund and transfer-reversal records, order tax/discount fields, and a signed financial ledger. The payment-hold migration adds delivery disputes, lifecycle timestamps, and vendor wallets. The marketplace reconciliation migration adds dispute refund allocations, Connect-account status, payout attempt history, chargeback and bank-payout records, and recovery-balance tracking. Apply all pending migrations with `npx prisma migrate deploy` before deploying.

Stripe Connect webhooks should subscribe to `account.updated`, `transfer.created`, `transfer.updated`, `transfer.reversed`, `payout.created`, `payout.paid`, `payout.failed`, `payout.canceled`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `checkout.session.async_payment_failed`, `refund.created`, and `refund.updated`. Enable connected-account events for account and bank-payout updates. Vendor recovery balances are automatically offset against later sale earnings before they become payable; failed transfer reversals remain visible to admins and can be retried. Admin delivery-dispute resolutions support delivery confirmation, claim rejection, full Stripe refund, carrier-loss refund, manual settlement, closure, and reopening.

Cash-on-delivery collection and refunds remain external/manual. Standard return refunds are limited to eligible product amounts (shipping/tax allocation is not implemented); delivery-dispute refunds refund the full Stripe order total. A lost Stripe chargeback is recorded and blocks any not-yet-released payout while active, but its final financial loss allocation still requires admin reconciliation. Delivery disputes intentionally remain payout-blocking until an administrator resolves them; there is no safe automatic default for deciding a delivery claim. Stripe and database behavior must be exercised in a configured staging environment before accepting production orders.

For card-paid orders, the automated release gate is: all vendor shipments marked delivered → customer accepts or the 48-hour dispute deadline passes with no open dispute → seven-day return period expires with no active return/replacement case → vendor wallet funds move from pending to available → the scheduled worker creates the Stripe Connect transfer. The route and Vercel schedule are included, but a live database migration, Vercel Cron execution, and test-mode Connect transfers must be verified in the target deployment before describing payouts as production-tested.

Vendors connect and manage payouts from Earnings using Stripe-hosted onboarding. The current application no longer retrieves or stores bank details. The `20261108090000_remove_vendor_bank_details` migration removes previously stored bank names, last-four values, and bank verification statuses; until it is applied those legacy values remain in the database. Deploy the updated application before applying this migration so older deployments are no longer writing those columns. Existing Connect accounts and payout records are preserved; an older application rollback requires restoring the removed columns.

## Security and operations

Apply committed Prisma migrations before deploying the new account, wishlist, shipping, commission, payout, and rate-limit features. Production rate limiting uses PostgreSQL; the no-database demo mode uses a process-local limiter. Mutating API requests must originate from the configured `NEXTAUTH_URL`; Stripe webhooks instead require valid Stripe signatures.

Use managed PostgreSQL with TLS, secure OAuth redirect URLs, a trusted secret manager, and a verified Stripe webhook endpoint. Do not accept production payments until Stripe keys, Connect capabilities, webhook delivery, and vendor onboarding have been tested in Stripe's test mode.

## Branding

The header and footer use `public/assets/logo/logo.png`; the existing SVG wordmark is `public/assets/branding/gramerbazaar-wordmark.svg`. Keep both assets and the existing slogan, **“A little more local, a lot more lovely.”** For brand assets and palette guidance, see [docs/branding-guide.md](docs/branding-guide.md).

## Google Merchant Center feed

Admin ? Google Merchant (/admin/marketing/google-merchant) holds settings, category mapping and feed reports. Feeds are generated live and streamed in batches at /api/merchant/feed/products.xml, .json and .csv (optional ?vendor=slug); add one as a scheduled fetch in Merchant Center. /api/cron/merchant-feed (hourly, CRON_SECRET) validates the catalog in resumable batches for the dashboard report. No Google credentials or API calls are used; Google-side approval status is not imported.

Apparel attributes: vendors set `gender` (male, female, unisex) and `age_group` (adult, kids, toddler, infant) on the product form; admins can set per-category defaults under Apparel defaults. Products in an apparel Google category (not jewelry or handbags) without either value get `MISSING_GENDER` / `MISSING_AGE_GROUP` warnings in diagnostics. Requires migration `20261111140000_product_apparel_attributes` (not yet applied).

## Social media (Meta) � Phase 1

Admin page: `/admin/social`. Platform-owned Facebook Page + Instagram Business account only (no vendor/affiliate accounts).

- Env: `META_APP_ID`, `META_APP_SECRET`, `META_GRAPH_VERSION`, `SOCIAL_TOKEN_ENCRYPTION_KEY` (32 bytes base64). See `.env.example`.
- Meta app redirect URI: `${NEXT_PUBLIC_SITE_URL}/api/admin/social/meta/callback`.
- Apply migration `20261111070000_social_meta_foundation` (`prisma migrate deploy`); it is not applied automatically.
- Daily cron `/api/cron/social-health` checks token health (CRON_SECRET bearer).
- Publishing needs Meta App Review and Business Verification.
- Rule: if product price or sale price changes after approval and before publish, publishing is blocked and re-approval is required.

### Phases 2-3: content and tracking

- `META_GRAPH_VERSION` is required (no default); use the latest stable version shown in the Meta dashboard. Only `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `instagram_basic`, `instagram_content_publish` are requested; insights scopes come with Analytics.
- Templates and drafts: `/admin/social/templates`, `/admin/social/drafts`. Nothing publishes yet.
- Every draft gets a tracking link `/m/[code]` (house link by default; an affiliate link only if the campaign explicitly selects one).
- `/m/[code]` records `SocialLinkClick` and sets a separate signed social cookie. Affiliate-linked social clicks issue the same affiliate cookie and `AffiliateClickEvent` as `/r/[code]`; house links never set or clear the affiliate cookie, so the last valid affiliate click still wins.
- Bots/link previews are recorded as bot clicks and get no cookies. Checkout records `SocialConversion` per matching order item, independent of `AffiliateAttribution`.
- Analytics: `GET /api/admin/social/analytics?from=&to=&campaignId=`.

### Phase 4: approval and publishing

- Flow: DRAFT -> PENDING_APPROVAL -> APPROVED -> PUBLISHING -> PUBLISHED. Reject: PENDING_APPROVAL -> REJECTED. Failures: FAILED (safe to retry) or UNKNOWN (Meta did not confirm; an admin must check the account and confirm "not posted" before retrying). Scheduling is not built yet.
- Queue and Publish Now / Retry / Approve / Reject / Cancel: `/admin/social/queue`. Submit drafts from `/admin/social/drafts`. API: `GET /api/admin/social/posts`, `POST /api/admin/social/posts/[postId]` with `{action: submit|approve|reject|cancel|publish|retry}`, `GET` the same path for the audit trail (`SocialPostEvent`).
- Publishing is blocked when: social is switched off, the account is disabled / NEEDS_ATTENTION / not ACTIVE, the daily limit is reached, the same product was posted to the account in 24h, the post was cancelled, or the product is no longer eligible. A price or sale price change reverts the post to DRAFT and needs a new approval.
- Meta error handling: expired/revoked access sets the account to NEEDS_ATTENTION, the connection to EXPIRED (code 190) and notifies admins.
- Deploy: stop `next dev`, run `npx prisma generate`, then `npx prisma migrate deploy` (adds `SocialPostEvent`).


### Phase 5: scheduling and worker

- Flow: APPROVED -> SCHEDULED -> PUBLISHING -> PUBLISHED. Schedule/Reschedule/Unschedule in `/admin/social/queue`; API actions `schedule` (`scheduledAt` ISO) and `unschedule`. Time must be 1 minute to 90 days ahead, inside the campaign window, and within the per-account UTC-day limit (scheduled + published posts count).
- Worker: `GET /api/cron/social` (Bearer `CRON_SECRET`, every 5 min in `vercel.json`). A DB lease (`SocialWorkerLease`) blocks overlapping runs; the per-post reservation blocks double publishing. Each run: reconcile stale PUBLISHING posts (with an external id -> PUBLISHED, otherwise UNKNOWN), backfill missing permalinks, publish due posts (max 5 per run), retry eligible failures.
- Auto-retry: only TRANSIENT, RATE_LIMIT and pre-publish AMBIGUOUS failures, with backoff (5 min, 30 min for rate limits, doubling), max 3 attempts. Permanent failures and UNKNOWN always wait for an admin.
- Deferred, stays SCHEDULED: daily limit reached, social switched off, account not ready. Released to APPROVED: more than 6h late, campaign ended/cancelled/outside window. Price change -> DRAFT, re-approval required.
- Deploy: stop `next dev`, `npx prisma generate`, `npx prisma migrate deploy` (adds `SocialWorkerLease`, `SocialPost.lastErrorKind/nextAttemptAt`). Set `CRON_SECRET`.

## Admin Database Management

- /admin/users (Customer Database) and /admin/vendors (Vendor Database): admin-only data tables with summary KPIs, search, filters, sorting, pagination, view, edit, disable/suspend/activate and delete. /admin/database redirects to /admin/users.
- Export CSV/.xlsx (filtered or all records) and import customers/vendors from CSV/.xlsx (max 1000 rows, 2 MB; validate-only mode; existing emails skipped; vendors imported pending approval; no passwords set).
- Spending/sales count only PAID orders not cancelled/refunded. Pending payouts = VendorPayout rows not TRANSFERRED/NO_PAYOUT_DUE.
- Delete is soft by default (isActive=false, deletedAt); permanent delete is allowed only for accounts with no linked records. Every action is written to AdminAccountAudit.
- Migration 20261112000000_admin_account_management adds User.lastLoginAt, deletedAt, deletedById and AdminAccountAudit. Run 
px prisma generate and 
px prisma migrate deploy.
