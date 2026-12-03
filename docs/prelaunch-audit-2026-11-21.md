# myUSAbazaar — Pre-Launch Audit (2026-11-21)

## How this audit was done

- **Code:** all 569 source files, the Prisma schema (103 models), the 71 migrations and the 132 API routes.
- **Scanners:**
  - knip for unused files, exports and dependencies.
  - Scripted checks for:
    - auth and role guards
    - origin and rate-limit checks
    - foreign-key indexes
    - environment variables
    - CSV escaping
    - upload validation
- **Build checks:** `tsc` and `eslint` both clean (0 errors). `next build` succeeds.
- **Tests:** 206 tests: 167 pass, 39 fail.
  - All 39 failures need a live database that this environment cannot provide.
  - The same 39 fail before and after this audit's changes, so none are new.
- **Migrations:** all 71 applied twice on PGlite. Every one is idempotent.
- **Mobile testing:** headless Chrome with device emulation on the production build, without a database:
  - iPhone 390 px
  - Android/Samsung 360 px
  - iPad 820 px

  Pages tested:
  - Home
  - Search
  - Product
  - Cart
  - Checkout
  - Login
  - Register
  - Seller signup
  - Help
  - Privacy
  - Forgot password

**Not tested live:**
- Signed-in pages (vendor, customer and admin dashboards, Earnings, Payouts, Payments Health). They need a seeded database and a session, so their mobile layout was checked from the CSS only.
- Real Safari and Samsung Internet engines. Emulation uses Chrome's engine.
- Stripe and PayPal mobile flows. They run on Stripe-hosted and PayPal-hosted pages.
- Face ID. It needs a physical device.

Run the checklist at the end on a real iPhone and a real Android phone before launch.

---

## 10. Launch readiness

### A. Critical — breaks launch (configuration, not code)

| # | Issue | Fix |
|---|---|---|
| A1 | Both Stripe webhook destinations point to the WordPress site (`https://myusabazaar.com/?amk_stripe_webhook=1`). Card payments will never be confirmed, so orders stay PENDING. | In Stripe → Developers → Webhooks, set **both** destinations to `https://www.myusabazaar.com/api/stripe/webhook`. Copy each signing secret into `STRIPE_WEBHOOK_SECRET` (Your account) and `STRIPE_CONNECT_WEBHOOK_SECRET` (Connected accounts). Then click **Send test webhook** and confirm Payments Health shows a processed event. |
| A2 | Migrations not yet applied in production: `20261121000000_account_security`, `20261121010000_marketing_analytics` and `20261121020000_foreign_key_indexes`. Security, analytics and marketing pages fail without them. | Deploy. `vercel-build` runs `scripts/vercel-migrate.mjs`. Payments Health → Required migrations must show all of them applied. |
| A3 | `CRON_SECRET` must be set. Without it, payout holds, PayPal reconciliation, cart emails and campaigns never run. | Set it in Vercel (Production). Payments Health shows the row. |
| A4 | The Earnings code (OTP) was reported as bypassed. The code is fixed, but the fix only takes effect once deployed. | After deploying, confirm Payments Health → "Running commit" is the latest. In Security settings, remove any trusted device, then open Earnings: a code must be emailed and required. |

### B. High — fix before launch

Items marked ✅ were fixed in this audit.

| # | File | Problem | Impact | Status |
|---|---|---|---|---|
| B1 | `src/components/MarketplaceSearch.tsx` | Typing one character in the header search showed 4 fake demo products (e.g. "Handwoven Jute Tote"). | Fake products visible to every visitor. | ✅ Removed |
| B2 | `src/app/products/[slug]/page.tsx` | In production, `/products/handwoven-jute-tote` etc. rendered a demo product with an Add to bag button. | Fake purchasable pages; checkout fails. | ✅ Demo items only appear without a database (local development) |
| B3 | `src/app/categories/[slug]/page.tsx` | Unknown category slugs fell back to the demo category list. | Fake category pages. | ✅ Same fix |
| B4 | `src/lib/checkout-shipping.ts` | `console.log("VENDOR", vendor)` and `console.log("GROUP PRODUCTS", …)` ran on every checkout. | Vendor addresses written to production logs (PII). | ✅ Removed |
| B5 | `src/lib/checkout-shipping.ts` | `weightUnit` is nullable. When it was NULL, `convertWeight()` returned `undefined`, giving NaN, and checkout failed with "Invalid weight". | Legacy products cannot be bought. | ✅ NULL or unknown units now mean grams, as documented |
| B6 | `next.config.mjs` | No security headers: no `X-Frame-Options`, `nosniff`, `frame-ancestors` or `Permissions-Policy`. | Admin and payout pages could be framed (clickjacking). | ✅ Added to every response (verified with curl) |
| B7 | `src/lib/audiences.ts` | The audience CSV export did not neutralise `=`, `+`, `-` and `@`. A customer named `=HYPERLINK(...)` would run as a formula in Excel. | CSV/formula injection against the admin. | ✅ Uses the shared `toCsv` (formula-safe, BOM). Test added |
| B8 | `prisma/schema.prisma` | 17 foreign-key columns had no index. Hot ones included `OrderItem.orderId` and `.productId`, `Product.vendorId`, `Review.productId`, `Session/Account.userId`, `CartItem.productId`, `VendorPayout.orderId` and `PayoutLog.orderId`/`.vendorId`. PostgreSQL does not index foreign keys automatically. | Full table scans on every order page, vendor dashboard and cascade delete as data grows. | ✅ New migration `20261121020000_foreign_key_indexes` (idempotent, tested) |
| B9 | `src/app/globals.css` | Form inputs were 12–13 px. | iPhone and iPad Safari zoom the whole page every time a field is tapped (login, register, checkout, address). | ✅ 16 px on phones and touch tablets. Measured: 0 small inputs on phones |
| B10 | `src/app/globals.css` / `AddressRegionFields` | The State `<select>` grew to the width of its longest option. | `/register` and `/vendor/register` scrolled sideways on phones (399 px page on a 360 px screen). | ✅ `.form-field` is now `minmax(0,1fr)`. Measured: no horizontal scroll on any tested page |
| B11 | `src/app/globals.css` | Tap targets were too small: header Sign in/Bag 17×29 px, category tabs 22 px tall, footer links 18 px, quantity buttons 27×28, wishlist heart 34, hero arrows 34, hero dots 9. | Mis-taps on phones; fails the 44 px guideline. | ✅ 44 px minimum on touch screens. Icon buttons got invisible larger hit areas, so the look is unchanged |
| B12 | `public/manifest.webmanifest` + `src/app/manifest.ts` | Two manifests. The public file wins; the app one had no icons. | Confusing; risk of shipping a manifest without icons. | ✅ Public manifest completed (id, scope, lang, icon purpose). **Delete `src/app/manifest.ts`** (see cleanup) |

### C. Medium — fix soon after launch

| # | File | Problem | Recommendation |
|---|---|---|---|
| C1 | `src/lib/catalog-server.ts` `getCatalogProducts()` | Loads **every** active product with its reviews and variants, plus a `groupBy` over all paid order items. It runs on every Home, Category and Search request. `src/app/api/assistant/route.ts` `loadCatalog()` does the same for each AI question. | Use database-side filtering and pagination: category pages filter by `categoryId` with `take`, and search uses `contains` with `take`. Precompute "sold" counts. |
| C2 | `src/app/layout.tsx` (auth/session in layout) | Every page is rendered dynamically with `Cache-Control: no-store`, including the public catalog. | Cache public pages (`revalidate`) and move session-dependent UI to client components. This cuts database load and time to first byte. |
| C3 | `src/app/products/[slug]/page.tsx` | The product is queried twice per request (`generateMetadata` and the page). | Wrap the lookup in React `cache()`. |
| C4 | `src/components/Assistant.tsx` (floating "Ask myUSAbazaar AI") | On phones the button covers the hero slider dots and the bottom of forms (seen on Home and Register screenshots). | Hide it on form pages or shrink it to an icon at ≤ 700 px. Add bottom padding to `.subpage` equal to its height. |
| C5 | `src/components/MarketplaceSearch.tsx` | The category chips shown before typing come from the static demo list (`lib/catalog.ts`), not the database. | Pass the real categories from the server. |
| C6 | `next.config.mjs` | Only `frame-ancestors` CSP is set; there is no script-src policy. | Add a report-only CSP that allows Stripe, PayPal and Google, observe it for a week, then enforce it. |
| C7 | `src/components/ProductCard.tsx`, search, category JSON-LD | Product links used `/products/{id}`, but the canonical URL is `/products/{slug}`. | ✅ Fixed: links and JSON-LD use the slug via `productPath()`. |
| C8 | `src/app/products/[slug]/page.tsx` metadata | The meta description was the product name. | ✅ Fixed: now uses the first 158 characters of the product description. |
| C9 | `src/app/layout.tsx` / `src/lib/seo.ts` | The default Open Graph/Twitter image was the 2.4 MB, 1536×1024 logo declared as 512×512. | ✅ New `public/og-image.jpg` (1200×630, 59 KB). Organization logo is now `icon-512.png`. |
| C10 | `src/app/api/vendor/orders/[orderId]/packing-slip/route.ts` | Embedded the 2.4 MB logo in every packing-slip PDF. | ✅ Uses `public/assets/logo/logo-print.png` (91 KB). |
| C11 | PWA / `src/app/sw.js/route.ts` | The service worker was only registered after a push opt-in, and there was no offline page. | ✅ Registered for every visitor. Page loads fall back to a built-in offline page; nothing else is cached, so prices and stock stay live. |
| C12 | `.env.example` | Missing `STRIPE_CONNECT_WEBHOOK_SECRET`, `VAPID_*`, `DIRECT_URL`, `MIGRATE_ON_BUILD`, `SHIPPING_FALLBACK_RATE` and `NEXT_PUBLIC_FACEBOOK_APP_ID`. A stale comment said "no campaign worker is active". | ✅ Updated. |
| C13 | `public/assets/logo/logo.png` (2.4 MB), `public/sounds/notification.wav` (435 KB) | Oversized source assets. | Compress the logo PNG (or use the SVG wordmark) and convert the sound to `.mp3`/`.ogg` (about 20 KB). |

### D. Low — post-launch

- **Large files to split** (by size):

  | File | Size | Split into |
  |---|---|---|
  | `src/components/VendorProductForm.tsx` | 54 KB, 871 lines | Media uploader, variants editor, shipping fields, pricing |
  | `src/lib/order-payout-workflow.ts` | 43 KB | Release, PayPal payouts, holds |
  | `src/lib/return-workflow.ts` | 34 KB | — |
  | `src/lib/affiliate-payout.ts` | 33 KB | — |
  | `src/lib/admin-accounts.ts` | 31 KB | — |
  | `src/app/api/checkout/route.ts` | 29 KB | Validation, pricing, order creation, provider session |
  | `src/app/api/stripe/webhook/route.ts` | 27 KB | One handler per event type |

  All are server code except the product form, so the client bundle impact is small. This is a maintainability issue.
- **Unused NextAuth tables:** `Session` and `VerificationToken` tables are unused under the JWT strategy. Keep them, because the Prisma adapter expects the models.
- **Product titles:** product pages use `absoluteTitle` (no "| MyUSAbazaar" suffix). Consider adding the brand.
- **Unused type exports:** 62 unused **type** exports, which have no runtime cost.

---

## 1. Project audit — dead code (auto-cleaned)

| File | Problem | Action |
|---|---|---|
| `src/lib/address-regions.ts` | `getPostalCodeLabel()` unused | Removed |
| `src/lib/carriers.ts` | `carrierCodes` unused | Removed |
| `src/lib/internal-shipping.ts` | `getInternalShippingCost()` unused | Removed |
| `src/lib/marketing-campaigns.ts` | `frequencyLabels` unused | Removed |
| `src/lib/marketing-queue.ts` | `enqueueMarketingItem()` unused | Removed |
| `src/lib/order-payout-workflow.ts` | `getCarrierTrackingUrl()`, `deliveryDisputeWindowMs` and their orphaned import/constant unused | Removed |
| `src/lib/paypal-disputes.ts` | `isActivePayPalDisputeStatus()` unused | Removed |
| `src/lib/paypal.ts` | `getPayPalCapture()` and its schema unused | Removed |
| `src/lib/return-policy.ts` | `defaultReturnRefundPolicy` unused | Removed |
| `src/lib/return-workflow.ts` | `isTerminalReturnStatus()`, `userLabel()`, `newCaseMessageId()` and the `randomUUID` import unused | Removed |
| `src/lib/shipping-calculation.ts` | `normalizeShippingDimensions()`, `hasCompleteShippingDimensions()` unused | Removed |
| `src/lib/analytics.ts` | Duplicate `VISITOR_COOKIE` (the client module owns it) | Removed |
| `src/lib/registration-email.ts` | Debug `console.log("EMAIL SENT SUCCESSFULLY")` | Removed |
| `src/components/SocialDrafts.tsx` | Misplaced `eslint-disable` (did nothing) plus a raw `<img>` | Now `next/image`; eslint fully clean |
| `package.json` | `qrcode.react` dependency never imported | Removed (lock updated) |

TODO/FIXME/HACK comments: **none**. Mock data: only `src/lib/catalog.ts` demo items, now limited to running without a database. Test-only logic in production: none found. `CHECKOUT_DEBUG` logging is off in production unless explicitly enabled.

### Files to delete (I can write to your folder but not delete; run once in PowerShell from the project folder)

```powershell
# Dead code (nothing imports these; build verified without them)
git rm src/components/CustomerPaymentMethods.tsx src/components/PayPalCheckoutButtons.tsx `
  src/lib/paypal-sdk-client.ts src/lib/easypost-shipping.ts src/lib/unit-conversion.ts `
  src/app/api/account/payment-methods/route.ts src/app/manifest.ts

# Ad-hoc scripts that query the live database
git rm --ignore-unmatch test_checkout_logic.js test_live_data.js

# Stale AI-generated reports at the project root (superseded by this file)
git rm --ignore-unmatch AUDIT_*.md CODE_CHANGES_DETAILED.md CRITICAL_FIX_DOCUMENTATION.md DELIVERABLES_SUMMARY.md `
  DEPLOYMENT_APPROVAL.md IMPLEMENTATION_SUMMARY.md MULTI_VENDOR_SHIPPING_*.md PRODUCTION_LIVE_VERIFICATION.md `
  PRODUCTION_VERIFICATION_REPORT.txt QUICK_REFERENCE.md READY_FOR_TESTING.md SHIPPING_*.md SHIPPING_FINAL_SUMMARY.txt

# Local-only: 10 MB full project copy that includes a copy of .env (git-ignored), and an old build log
Remove-Item -Recurse -Force backup-before-migration, build.log
git commit -m "Pre-launch cleanup"
```

| File | Why it is dead |
|---|---|
| `CustomerPaymentMethods.tsx` | `export {}`; marked retired |
| `PayPalCheckoutButtons.tsx`, `paypal-sdk-client.ts` | Re-export shims; nothing imports them |
| `easypost-shipping.ts` (359 lines) | Replaced by `internal-shipping.ts`; nothing imports it |
| `unit-conversion.ts` | Duplicates `shipping-calculation.ts`; nothing imports it |
| `api/account/payment-methods` | Retired endpoint returning 410; no caller |
| `app/manifest.ts` | Shadowed by `public/manifest.webmanifest` |

---

## 3. Database audit

- **Schema:** 103 models, 71 migrations. All migrations replay cleanly twice.
- **Indexes:**
  - Added 17 foreign-key indexes (B8).
  - Still unindexed but low traffic (leave): `Social*.createdById`/`actorId`, `SupportMessage.senderId`, `ReturnMessage.senderId`, `PaymentReversalAllocation.orderItemId`, `PaymentAuditEvent.paymentReversalId`, `AffiliateAttribution.clickId`/`linkId`.
- **Duplicate tables:** none. `OrderBillingAddress` is used (order pages).
- **Unused tables:** `Session` and `VerificationToken` (see D).
- **Foreign keys:** all relations have FKs. Cascades are on user-owned data (cart, wishlist, reviews, accounts).
- **Slow query and N+1 risks:**
  - C1 (unbounded catalog loads).
  - Homepage `vendor.findMany` includes all products and reviews per vendor (`take: 6` vendors, but every product of each). Replace with an aggregate.
  - No per-row query loops were found in request paths. Batch jobs (cart reminders, campaigns) use set-based SQL.

## 4. Security audit

| Area | Result |
|---|---|
| Authentication | JWT sessions are rechecked against the database on every request: disabled, unverified, password-changed and revoked sessions all lose access. Passwords use bcrypt. Login and registration are rate-limited. **Pass** |
| Authorization | All 36 admin pages (plus the admin login page) call `requireAdmin()`. All admin APIs use `requireAdminApi`/`guardAdminMutation` or an explicit ADMIN check. Vendor pages use `requireVendor()`. Vendor APIs scope by `session.user.id`. No privilege-escalation path was found. **Pass** |
| CSRF | Every cookie-authenticated mutation goes through `protectMutation` (Origin check plus rate limit). Webhooks use signatures instead. **Pass** |
| Rate limiting | Database-backed buckets on auth, OTP, search, analytics, address and checkout. **Pass** |
| SQL injection | Raw SQL only through `Prisma.sql` tagged templates (parameterized). **Pass** |
| XSS | `dangerouslySetInnerHTML` is used only for JSON-LD (escapes `<`) and a fixed theme script. **Pass** |
| File uploads | Magic-byte checks, MIME allow-list, 5 MB limit for images and 10 MB for video, renamed attachments, `nosniff` on downloads. **Pass** |
| Payments | Prices and shipping are computed on the server from the database. Orders are marked paid only from verified Stripe and PayPal webhooks or captures. Webhook signatures are verified. Idempotent payouts. **Pass** |
| OTP | HMAC codes, 10-minute expiry, 5 attempts, 60-second cooldown. All payout and Stripe/PayPal settings APIs are gated. **Pass**, after deploy (A4) |
| WebAuthn | Challenges stored on the server and single use; origin, RP ID and user verification are checked. **Pass** |
| Cron | Constant-time Bearer check against `CRON_SECRET`. **Pass** |
| Headers / clickjacking | Were missing. **Fixed** (B6) |
| CSV export | Formula injection in the audience export. **Fixed** (B7) |
| Logging | PII in checkout logs. **Fixed** (B4) |

## 5. Performance

- **Fixed:**
  - Foreign-key indexes (B8).
  - Open Graph image reduced from 2.4 MB to 59 KB.
  - Packing-slip logo reduced from 2.4 MB to 91 KB.
  - Removed one unused dependency.
- **Open:** C1–C3 and C13.
- **Images:** all storefront images use `next/image`, which resizes the large logo automatically.

## 6. SEO

| Item | Status |
|---|---|
| Metadata, canonical URLs, Open Graph, Twitter cards | Present site-wide. Private sections are `noindex`. Default image is now 1200×630 ✅ |
| Structured data | Organization + WebSite (SearchAction) on every page. `Product` (offers, availability, brand, aggregateRating), `Store` (vendor) and `CollectionPage`/`ItemList` (category) plus breadcrumbs ✅ |
| Sitemap | Dynamic. Real slugs for products, categories, vendors and info pages. Demo URLs only without a database ✅ |
| robots.txt | Blocks admin, api, account, cart, checkout and vendor dashboard; allows product media ✅ |
| Fixed | Product meta description (C8), slug links (C7), fake demo pages no longer indexable (B2, B3) |

## 7–8. Mobile and touch (measured after fixes)

| Page | iPhone 390 | Android 360 | iPad 820 |
|---|---|---|---|
| Home, Search, Product, Cart, Checkout, Login, Register, Seller signup, Help | No horizontal scroll; 0 inputs under 16 px | Same | Same |

- **Before the fixes:**
  - `/register` was 383 px wide and `/vendor/register` 399 px, so both scrolled sideways.
  - Every form field triggered iOS zoom.
  - 30–50 undersized tap targets per page.
- **After the fixes:** the remaining "small" elements are inline text links (exempt) and icon buttons whose hit area is enlarged invisibly.
- **Tables:** the wide admin tables (orders, payouts, analytics, marketing, payment disputes, security audit) already sit in horizontal scroll containers. Tables placed directly in cards (social analytics, Google Merchant) now scroll too.

**Manual checks on real devices before launch:**
- Face ID/fingerprint sign-in and passkey creation.
- Stripe Checkout and PayPal/Venmo on iPhone Safari and Android Chrome.
- The "Add to Home Screen" plus push flow on iOS.
- The Earnings code screen.
- The admin and vendor dashboards at phone width.

## 9. PWA

| Item | Status |
|---|---|
| Manifest | id, scope, start_url, standalone, theme, 192 and 512 icons ✅ |
| Service worker | `/sw.js`, registered for every visitor ✅ |
| Offline page | Built in ✅ |
| Push | VAPID web push (desktop, Android, iOS 16.4+ from the Home Screen) |
| Icons | `apple-touch-icon` 180, favicon |
| Missing | A maskable icon (Android shows the icon on a white circle) |

---

## 12. Scores

| Area | Score |
|---|---|
| Security | **86/100** |
| Performance | **68/100** |
| SEO | **84/100** |
| Mobile UX | **80/100** (public pages measured; dashboards not rendered) |
| Accessibility | **74/100** (labels, focus and tap targets good; no full screen-reader pass) |
| Marketplace Readiness | **78/100** |
| Production Readiness | **72/100** |

### Verdict: **Not Safe to Launch — yet**

The code is in launch shape. The blockers are the four configuration items in A:
1. The Stripe webhooks point to WordPress, so card orders would never be marked paid.
2. Three migrations must be applied.
3. `CRON_SECRET` must be set.
4. The Earnings code fix needs to be deployed and verified.

Once those four are done and the manual device checks pass, it is **Safe to Launch**. C1 and C2 (catalog query size and page caching) should follow within the first weeks, as traffic and product count grow.
