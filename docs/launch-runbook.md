# GramerBazaar — Launch Runbook (2026-11-21)

Work through the sections in order. Each step says what to do, where to do it, and what you should see.

**Payments Health** (Admin → Payments health) is the single place to confirm each step. Every blocker below has a row there.

> **Domains**
> - Next.js marketplace: `https://gramerbazaar.com`
> - Old WordPress classifieds: `https://gramerbazaar.com/?amk_stripe_webhook=1` (AmericanMarket theme)
>
> If Payments Health → Stripe → **"Webhook URL to register"** shows a different address, use that one. It is built from `NEXTAUTH_URL`.

---

## 1. Stripe webhooks

### 1.1 What exists now

I can't see your Stripe account. What follows comes from your earlier screenshots and the app's own check.

**Payments Health → Stripe → "Webhook destination"** lists every destination in your Stripe account. The app reads the list from the Stripe API.

| Destination | Owner | How to recognize it |
|---|---|---|
| `https://gramerbazaar.com/?amk_stripe_webhook=1`, scope **Your account** | **Old WordPress** (AmericanMarket theme Stripe plugin) | `?amk_stripe_webhook=1` in the URL |
| `https://gramerbazaar.com/?amk_stripe_webhook=1`, scope **Connected accounts** | **Old WordPress URL.** It was probably created by mistake for the marketplace, since WordPress does not use Stripe Connect. | Same URL, scope "Connected accounts" |
| `https://gramerbazaar.com/api/stripe/webhook` | **Next.js marketplace** | **Does not exist yet.** This is the blocker. |

Because no destination points to `/api/stripe/webhook`, card orders on the marketplace are never marked paid.

### 1.2 Create the marketplace destinations

Make sure the Dashboard is in **Live mode** (the toggle at the top right must not say "Test mode"). Then add two destinations with the same URL.

**Destination A: Your account (required)**

1. Stripe Dashboard → **Developers** → **Webhooks** (or **Workbench** → **Webhooks**) → **+ Add destination**.
2. **Events from:** `Your account`. **API version:** the default.
3. **Select events** (12):
   ```
   checkout.session.completed
   checkout.session.async_payment_succeeded
   checkout.session.async_payment_failed
   checkout.session.expired
   charge.dispute.created
   charge.dispute.updated
   charge.dispute.closed
   refund.created
   refund.updated
   transfer.created
   transfer.updated
   transfer.reversed
   ```
4. **Destination type:** `Webhook endpoint` → Continue.
5. **Endpoint URL:** `https://gramerbazaar.com/api/stripe/webhook`
   - Exact, with `www.`.
   - Stripe does not follow redirects. Without `www`, deliveries fail with 3xx.
6. **Description:** `GramerBazaar marketplace (Next.js)` → **Create destination**.

**Destination B: Connected accounts (recommended)**

Keeps vendor Stripe Connect status and bank payouts in sync.

1. **+ Add destination** → **Events from:** `Connected accounts`.
2. Select events (9):
   ```
   account.updated
   account.external_account.created
   account.external_account.updated
   account.external_account.deleted
   payout.created
   payout.updated
   payout.paid
   payout.failed
   payout.canceled
   ```
3. Webhook endpoint → **same URL** `https://gramerbazaar.com/api/stripe/webhook`.
4. Description: `GramerBazaar marketplace — connected accounts` → Create.

### 1.3 Secrets

Each destination has its own signing secret. The app accepts either secret on the same URL.

1. Open Destination A → **Signing secret** → **Reveal** → copy `whsec_…`.
2. Open Destination B → reveal → copy its `whsec_…`.
3. Vercel → your project → **Settings** → **Environment Variables**:

   | Key | Value | Environment |
   |---|---|---|
   | `STRIPE_WEBHOOK_SECRET` | `whsec_…` from **Destination A** | Production |
   | `STRIPE_CONNECT_WEBHOOK_SECRET` | `whsec_…` from **Destination B** | Production |

   If `STRIPE_WEBHOOK_SECRET` already exists, **Edit** it. The old value belongs to the WordPress destination and will not verify marketplace events.
4. **Deployments** → latest Production deployment → **⋯** → **Redeploy**. Environment variables only apply to new deployments.

### 1.4 Send a test webhook

Use either method:

- **Dashboard:** Webhooks → open Destination A → **Send test event** (or **⋯ → Send test event**) → `checkout.session.completed` → Send.
- **Stripe CLI** (optional):
  ```powershell
  stripe login
  stripe trigger checkout.session.completed --live
  ```

### 1.5 Expected results

| Where | Expected |
|---|---|
| Stripe → Destination A → **Event deliveries** | `checkout.session.completed`, **HTTP 200** |
| Payments Health → Stripe → **Webhook secret** | OK |
| Payments Health → Stripe → **Webhook destination** | OK. The destination for `/api/stripe/webhook` is found and the critical events are subscribed. |
| Payments Health → Stripe → **Last webhook received** | `checkout.session.completed` with the time you sent it |
| Orders | **No change.** This is expected: a test event has no GramerBazaar `orderId`, so the app answers 200 and records it as **ignored**. Only a real checkout marks an order paid. That is a deliberate safety rule: never mark PAID without provider confirmation. |

**Order automatically marked paid** is proven by the real-payment test in §4.2: buy a $1 product, and within seconds the order shows **Paid** with no manual step.

**If the delivery is not 200:**

| Delivery | Meaning |
|---|---|
| 400 | Signing secret does not match this destination. Recopy it and redeploy. |
| 503 | Secret not set in this deployment. Redeploy after setting it. |
| 3xx / 404 | Wrong URL. Check `www` and the path. |

### 1.6 The WordPress destinations

**First check:** does the WordPress classifieds site still take Stripe payments (paid ads, featured listings)?
- Look in WP Admin → AmericanMarket theme / payment settings.
- In Stripe → Payments, look for recent payments that came from WordPress.

| WordPress destination | Still takes Stripe payments | Doesn't |
|---|---|---|
| `?amk_stripe_webhook=1`, **Your account** | **Keep it.** It may also receive marketplace checkout events; WordPress ignores sessions it did not create. | **Disable** it (destination → ⋯ → Disable). Delete it after 2 weeks with no problems. |
| `?amk_stripe_webhook=1`, **Connected accounts** | **Delete.** WordPress does not use Stripe Connect. | **Delete.** |

Never point a WordPress destination at `/api/stripe/webhook`, and never reuse its secret.

---

## 2. CRON_SECRET

### 2.1 What it does

Vercel runs the scheduled jobs in `vercel.json` once a day. When the variable `CRON_SECRET` exists, Vercel sends `Authorization: Bearer <CRON_SECRET>` with each call. The app rejects any call without the matching secret (HTTP 401), so strangers cannot trigger payouts or emails.

**If `CRON_SECRET` is not set, every job is rejected and nothing scheduled ever runs.**

### 2.2 What depends on it

| Job (`vercel.json`) | Schedule (UTC) | Runs |
|---|---|---|
| `/api/cron/process-order-holds` | 00:00 daily | **Vendor payout processing** (holds → ready, auto release if enabled), **order hold processing** (delivery and return windows), **PayPal reconciliation** (abandoned orders, refunds, disputes, PayPal/Venmo payouts), queued order emails, tracking sync, VIP, affiliate approvals |
| `/api/cron/marketing` | 00:00 daily | **Abandoned cart emails** (24 h / 7 d / 14 d), **marketing campaigns** (email and push) |
| `/api/cron/merchant-feed` | 00:00 daily | Google Merchant feed |
| `/api/cron/social`, `/social-insights`, `/social-health` | daily | Facebook/Instagram publishing and insights (only if Meta is configured) |

### 2.3 Generate a secret

Run this in PowerShell on your PC (uses Node's secure random generator):

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

The output is 64 hex characters, for example `9f2c4e…` (use your own, never this example). Keep it out of git and chat.

### 2.4 Add it to Vercel

1. Vercel → project → **Settings** → **Environment Variables** → **Add New**.
2. Key `CRON_SECRET`. Value: the 64-character string. Environments: **Production** (Preview is optional).
3. **Save**, then **Deployments** → latest → **⋯ → Redeploy**.

### 2.5 Verify it works

1. **Vercel → Settings → Cron Jobs:** the six jobs are listed. Click **Run** next to `/api/cron/process-order-holds`, then `/api/cron/marketing`.
2. **Vercel → Logs** (filter `/api/cron`): status **200**. A 401 means the secret is missing or mismatched, or you didn't redeploy.
3. **Manual call** (optional; PowerShell, replace `<secret>`):
   ```powershell
   curl.exe -s -H "Authorization: Bearer <secret>" https://gramerbazaar.com/api/cron/marketing
   ```
   Expected: JSON such as `{"carts":{…},"campaigns":{…}}`.
4. **Payments Health → Cron** (new section, below).

### 2.6 Cron health verification (implemented today)

Each job now records its last run, failure or rejected call. Payments Health shows them:

| Row | OK | Warning / Error |
|---|---|---|
| Cron → CRON_SECRET | Set | **Error:** missing (nothing runs) |
| Cron → Orders, payouts & PayPal reconciliation | Last success < 26 h ago, with duration | Never ran (warning); last run failed, stale > 26 h, or last call rejected (error) |
| Cron → Marketing (cart emails & campaigns) | Same | Same |
| Cron → Google Merchant feed | Same | Warnings only (not critical) |

Files:
- `src/lib/cron-health.ts` (new) and `src/lib/cron-health.test.ts` (3 tests, passing).
- The three cron routes record runs.
- `src/lib/payment-health.ts` shows the rows.

---

## 3. Production deployment

### 3.1 Pre-launch deployment checklist

Run in PowerShell from `C:\GramerBazaar\GramerBazaar`.

- [ ] **Clean up first** (§6 and §7 below), then:
  ```powershell
  npm install
  npx tsc --noEmit
  npm run lint
  git status
  ```
  Expected: no TypeScript errors, no lint errors.
- [ ] Commit and push:
  ```powershell
  git add -A
  git commit -m "Pre-launch: hide-earnings control, cron health, audit fixes, cleanup"
  git push
  ```
- [ ] Set these in **Vercel → Settings → Environment Variables** (Production):

  | Variable | Notes |
  |---|---|
  | `DATABASE_URL`, `DIRECT_URL` | Neon pooled and unpooled connections |
  | `NEXTAUTH_URL` | `https://gramerbazaar.com` |
  | `AUTH_SECRET` | |
  | `STRIPE_SECRET_KEY` | `sk_live_…` |
  | `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | `pk_live_…` |
  | `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET` | From §1.3 |
  | `NEXT_PUBLIC_PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_ENV=live`, `PAYPAL_WEBHOOK_ID` | |
  | `SMTP_*` | Email delivery |
  | `CRON_SECRET` | From §2 |
  | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Push. Generate with `npx web-push generate-vapid-keys`. |
  | `RESEND_API_KEY`, `MARKETING_EMAIL_FROM` | Optional, for marketing email |
  | `GOOGLE_PLACES_API_KEY` | Optional |

- [ ] **Vercel → Deployments:** the new deployment runs `vercel-build`: `prisma generate`, then migrations (`scripts/vercel-migrate.mjs`), then `next build`. Expected: **Ready** (green).
- [ ] If the build log shows a migration error, stop. Nothing is half-applied, because each migration is idempotent. Send me the log.

### 3.2 Post-deployment verification checklist

Open **Admin → Payments health** after the deploy:

| # | Check | Payments Health row / action | Expected |
|---|---|---|---|
| 1 | Latest commit deployed | Deployment → **Running commit** | Your new commit hash and message |
| 2 | Migrations applied | Database → **Payment migrations** | "All payment migrations applied." The list now includes `…foreign_key_indexes` and `…vendor_hide_earnings`. |
| 3 | Payments Health clean | Whole table | No **Error** rows. Accepted warnings: Address Autocomplete (optional) and anything you chose not to configure. |
| 4 | Security features | Site → **Security code emails**; then open Vendor → Earnings | OK. A code is emailed and required (remove trusted devices first in Account → Security). |
| 5 | Marketing | Marketing → **Marketing email**; Admin → Marketing → Abandoned carts: **enable** | OK; settings saved |
| 6 | Analytics | Marketing → **First-party analytics**; browse two pages in a private window | Event count rises; Admin → Analytics shows visitors |
| 7 | Push | Marketing → **Push notifications**; on a phone, accept notifications | OK; Admin → Marketing → Push shows 1+ subscriber |
| 8 | Webhooks | Stripe → **Webhook secret / Webhook destination / Last webhook received**; PayPal → **Webhook id / Webhook registered** | All OK after the §1.4 test and a PayPal test |
| 9 | Cron | Cron → all rows (after **Run** in Vercel) | OK |
| 10 | Security headers | `curl.exe -sI https://gramerbazaar.com` | `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff` |

---

## 4. Real payment testing (live mode)

Use a real card and a real PayPal account on your own test vendor and product. Create a **$1.00** product with "Shipping cost included", approve it, and refund each test afterwards.

### 4.1 Stripe: vendor onboarding and Connect

| Step | Who | Action | Expected |
|---|---|---|---|
| 1 | Vendor | Register a test vendor → admin approves | Vendor dashboard opens |
| 2 | Vendor | Earnings → enter the emailed code → **Connect with Stripe** | Redirects to Stripe onboarding |
| 3 | Vendor | Complete onboarding (real bank details for the test) | Returns to Earnings; shows charges and payouts **enabled** (may take a minute) |
| 4 | Admin | Admin → Vendors | "Stripe Connect enabled · charges enabled · payouts enabled · synced …" |
| 5 | Admin | Payments Health → Stripe | "Vendors with Stripe Connect" ≥ 1; `account.updated` received |

### 4.2 Stripe: checkout and webhook

| Step | Who | Action | Expected |
|---|---|---|---|
| 1 | Customer | Buy the $1 product with a card | Stripe Checkout → success page |
| 2 | Customer | Orders | Order **Paid** within seconds (webhook); confirmation email |
| 3 | Vendor | Email + dashboard | New-order email (primary + secondary), notification, push |
| 4 | Admin | Payments Health | Last webhook received = `checkout.session.completed`, deliveries OK |
| 5 | Stripe | Destination A → Event deliveries | 200 |

### 4.3 Stripe: fulfilment, refund, payout release

| Step | Who | Action | Expected |
|---|---|---|---|
| 1 | Vendor | Shipping center → add tracking (or manual shipment) | Customer gets "shipped" email/push |
| 2 | Admin | Confirm delivery (Orders) | Customer gets "delivered"; 7-day return window starts |
| 3 | Admin | Admin → Payouts | Payout **held** until the window ends, then **Awaiting admin release** after the daily cron |
| 4 | Admin | **Release** (manual mode) | Stripe transfer created; status **Paid to vendor**; `transfer.created` webhook |
| 5 | Vendor | Earnings | Payout listed; Stripe pays out to the bank on Stripe's schedule |
| 6 | Customer/Admin | Second $1 order → refund from admin (or a return) | `refund.created` → order **Refunded**; customer refund email; no payout for it |

To test release without waiting 7 days, use a second order and the admin "accept delivery" / release flow your payout settings allow.

### 4.4 PayPal

| Step | Who | Action | Expected |
|---|---|---|---|
| 0 | Admin | Vendor adds a PayPal email → Admin → Vendors → **Verify PayPal account** | PayPal/Venmo/Pay Later shown for that vendor's products |
| 1 | Customer | Buy the $1 product with the PayPal button | Popup → approve → order **Paid** (capture) |
| 2 | Admin | Payments Health → PayPal → Last webhook | `PAYMENT.CAPTURE.COMPLETED` received |
| 3 | Admin | Refund the order | `PAYMENT.CAPTURE.REFUNDED`; order Refunded; customer email |
| 4 | Admin | Payout for a PayPal-paid order → Release | PayPal Payout to the vendor's PayPal email; `PAYMENT.PAYOUTS-ITEM.SUCCEEDED`; status Paid to vendor |
| 5 | Cron | Next daily run | PayPal reconciliation shows nothing stuck |

### 4.5 Workflow sign-off

- **Customer:**
  - Browse, then add to bag.
  - Check out with a card and with PayPal.
  - Confirmation email.
  - Order tracking.
  - Delivered notice.
  - Return request.
  - Refund email.
- **Vendor:**
  - Onboarding and OTP.
  - Stripe and PayPal setup.
  - New-order email to both addresses.
  - Ship and add tracking.
  - Return handling.
  - Payout visible.
  - Hide-earnings test: admin hides, vendor still gets order email, Earnings URL redirects.
- **Admin:**
  - Approve vendor and product.
  - Verify PayPal.
  - Confirm delivery.
  - Release payout.
  - Refund.
  - Payments Health clean.
  - Security audit shows the OTP, earnings-access and login events.

---

## 5. Real mobile testing

Use an **iPhone with Safari** (iOS 16.4+) and an **Android phone with Chrome**. Sign in as customer, vendor and admin as needed.

| Area | Test | Expected (both phones) |
|---|---|---|
| Home | Load, scroll, open menu, search | No sideways scrolling; bottom nav works; search suggestions appear after 2 letters (no demo products) |
| Product | Photos, variants, quantity, Add to bag, share | Buttons easy to tap; quantity ± works; no zoom on tap |
| Cart | Change quantity, remove | Totals update; no layout overflow |
| Checkout | Address (ZIP fills city/state), card checkout, PayPal | No page zoom when typing; Stripe page opens and returns; PayPal popup/redirect completes; order Paid |
| Register | Every field, State dropdown | Page stays within the screen width; no zoom; verification email arrives |
| Login | Password; **Remember me** | Signed in; stays signed in after closing the browser |
| Face ID / fingerprint | Account → Security → **Add passkey**; sign out → **Sign in with passkey** | Face ID / fingerprint prompt; signed in without a password; Security audit shows the event |
| Vendor dashboard | Overview, Products, Add product (photos from camera roll), Orders, Shipping | Forms usable; image upload works; tables scroll sideways inside their box |
| Earnings | Open → code email → enter code | Code arrives within a minute; Earnings opens; same phone not asked again for 30 days |
| Payouts | `/vendor/payouts` | Jumps to the payouts section; with Earnings hidden → back to dashboard with "Access denied" |
| Analytics (admin) | Admin → Analytics, switch ranges | Charts fit the width; numbers readable |
| Marketing (admin) | Traffic, Audiences, Campaigns, Push | Tabs and tables scroll; forms save |
| Push (Android) | Accept the prompt; send a test push campaign to yourself | Notification appears; tapping opens the site |
| Push (iPhone) | Safari → Share → **Add to Home Screen** → open from the icon → allow notifications → test push | Notification appears (iOS only allows web push from the Home Screen app) |
| Offline | Airplane mode → open a page | "You are offline" page with Try again |

Report anything that fails with the phone model, the page and a screenshot.

---

## 6. Delete the old backup folder

**Verified:**
- Nothing in the app references `backup-before-migration`. Source, scripts, `package.json`, `next.config.mjs` and `vercel.json` contain no reference.
- The only mentions are exclusions: `tsconfig.json` (exclude), `eslint.config.mjs` (ignore) and `.gitignore`. These make sure it is never built or committed. Leaving them is harmless.
- It is a full old project copy (about 10 MB) including a copy of `.env` with secrets. **Safe to delete.**

```powershell
cd C:\GramerBazaar\GramerBazaar

# 1. Was it ever committed? (should print 0)
(git ls-files backup-before-migration | Measure-Object).Count

# 2. If the number above is greater than 0, untrack it first:
#    git rm -r --cached backup-before-migration
#    git commit -m "Stop tracking local backup"

# 3. Optional: keep one zipped copy outside the project (contains secrets — store it privately)
# Compress-Archive -Path .\backup-before-migration -DestinationPath "$env:USERPROFILE\Documents\gramerbazaar-backup-before-migration.zip"

# 4. Delete it
Remove-Item -Recurse -Force .\backup-before-migration
Test-Path .\backup-before-migration   # should print False
```

> If step 1 printed more than 0, the old `.env` was in git history at some point. Rotate those secrets: Stripe secret key, PayPal secret, `AUTH_SECRET`, database password and SMTP password.

---

## 7. Delete remaining dead files

Each file was rechecked against the current code today.

| File | Still referenced? | Safe? | Why remove |
|---|---|---|---|
| `src/components/CustomerPaymentMethods.tsx` | No | Yes | Retired stub (`export {}`) |
| `src/components/PayPalCheckoutButtons.tsx` | No | Yes | Re-export shim; checkout uses `PayPalButtons` directly |
| `src/lib/paypal-sdk-client.ts` | No | Yes | Re-export shim, unused |
| `src/lib/easypost-shipping.ts` | No (only named in an old migration comment) | Yes | Replaced by `internal-shipping.ts` |
| `src/lib/unit-conversion.ts` | No | Yes | Duplicate of `shipping-calculation.ts` |
| `src/app/api/account/payment-methods/route.ts` | No caller | Yes | Retired endpoint (always 410) |
| `src/app/manifest.ts` | Shadowed | Yes | `public/manifest.webmanifest` is the one served |
| `test_checkout_logic.js`, `test_live_data.js` | No | Yes | Ad-hoc scripts that query the live database |
| `AUDIT_*.md`, `CODE_CHANGES_DETAILED.md`, `CRITICAL_FIX_DOCUMENTATION.md`, `DELIVERABLES_SUMMARY.md`, `DEPLOYMENT_APPROVAL.md`, `IMPLEMENTATION_SUMMARY.md`, `MULTI_VENDOR_SHIPPING_*.md`, `PRODUCTION_LIVE_VERIFICATION.md`, `PRODUCTION_VERIFICATION_REPORT.txt`, `QUICK_REFERENCE.md`, `READY_FOR_TESTING.md`, `SHIPPING_*.md`, `SHIPPING_FINAL_SUMMARY.txt` | No (documentation) | Yes | Outdated reports, replaced by `docs/prelaunch-audit-2026-11-21.md` and this runbook |
| `build.log` | No | Yes | Old local build output (already git-ignored) |

The production build was verified without these files.

```powershell
cd C:\GramerBazaar\GramerBazaar

git rm --ignore-unmatch src/components/CustomerPaymentMethods.tsx src/components/PayPalCheckoutButtons.tsx `
  src/lib/paypal-sdk-client.ts src/lib/easypost-shipping.ts src/lib/unit-conversion.ts `
  src/app/api/account/payment-methods/route.ts src/app/manifest.ts `
  test_checkout_logic.js test_live_data.js

git rm --ignore-unmatch AUDIT_*.md CODE_CHANGES_DETAILED.md CRITICAL_FIX_DOCUMENTATION.md DELIVERABLES_SUMMARY.md `
  DEPLOYMENT_APPROVAL.md IMPLEMENTATION_SUMMARY.md MULTI_VENDOR_SHIPPING_*.md PRODUCTION_LIVE_VERIFICATION.md `
  PRODUCTION_VERIFICATION_REPORT.txt QUICK_REFERENCE.md READY_FOR_TESTING.md SHIPPING_*.md SHIPPING_FINAL_SUMMARY.txt

# Untracked leftovers (if git rm said "did not match", the file was never committed)
Remove-Item -Force -ErrorAction SilentlyContinue test_checkout_logic.js, test_live_data.js, build.log, src\app\manifest.ts

npx tsc --noEmit
npm run lint
git commit -m "Pre-launch cleanup: remove dead code and stale reports"
```

---

## 8. Final launch readiness

### Remaining blockers (you must do these; I cannot reach Stripe or Vercel)

1. **Stripe marketplace webhook destinations and secrets** (§1). Until then, card orders are never marked paid.
2. **`CRON_SECRET` in Vercel plus a redeploy** (§2). Until then, no payouts, PayPal reconciliation, cart emails or campaigns run.
3. **Deploy and apply migrations** (§3). Five recent migrations must show as applied in Payments Health: `account_security`, `marketing_analytics`, `foreign_key_indexes`, `vendor_hide_earnings` and the earlier `stripe_webhook_received_at`.
4. **One real Stripe and one real PayPal $1 order end to end** (§4). This proves "Order automatically marked paid".

### Remaining warnings (launch is OK, fix soon)

- Catalog pages load every product per request, and public pages are not cached. Fine at launch size; fix as the catalog grows (audit C1, C2).
- The floating "Ask AI" button overlaps the hero dots and form bottoms on phones (audit C4).
- Full script Content Security Policy not yet enforced; only `frame-ancestors` (audit C6).
- No maskable app icon (Android shows the icon on a white circle).
- Signed-in dashboards were not rendered in my tests (no database here). §5 covers them on real phones.

### Recommended fixes after launch

In this order: catalog query limits and page caching → Ask AI button on mobile → report-only CSP → compress `logo.png` and the notification sound → split `VendorProductForm.tsx`.

### Code status (verified today)

- `tsc`: 0 errors. `eslint`: 0 errors and 0 warnings. `next build`: succeeds.
- Tests: 209 total. All 3 new cron-health tests pass. The other 39 failures need a live database and are unchanged.
- Migrations: 72, each replayed twice on a test Postgres (PGlite).

### Updated scores

| Area | Before audit | Now |
|---|---|---|
| Security | 86 | **88** (earnings-access control, cron rejection tracking) |
| Performance | 68 | **70** |
| SEO | 84 | **84** |
| Mobile UX | 80 | **82** |
| Accessibility | 74 | **74** |
| Marketplace Readiness | 78 | **84** |
| Production Readiness | 72 | **80** (cron health monitoring; remaining items are configuration) |

### Verdict: **NOT SAFE TO LAUNCH, until blockers 1–4 are done**

The code is ready. The four blockers are configuration and verification steps in Stripe and Vercel that only you can perform.

The moment Payments Health shows:
- no **Error** rows,
- Cron rows **OK**,
- Stripe "Last webhook received" with a real `checkout.session.completed`,
- and the $1 Stripe and PayPal orders both went **Paid** automatically,

the status becomes **SAFE TO LAUNCH**.
