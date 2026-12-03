# Social Marketing – Production Readiness Report

## Verdict
Code is ready for staging and App Review. Blocked only on external steps (Meta App Review, Business Verification, live Graph checks).

## Verification status
| Area | Status |
|---|---|
| Unit + route tests (98 across 9 suites, PGlite) | Pass, repeated runs stable |
| `tsc --noEmit` | Pass |
| ESLint | 0 errors, 2 pre-existing warnings (`SocialDrafts.tsx`) |
| Route tests: admin auth (anon/customer 403), CSRF/origin on mutations | Covered |
| Route tests: analytics report/click/insights, spend PATCH, campaigns list | Covered |
| Route tests: post queue, approve/reject/cancel/schedule/unschedule, publish guards | Covered |
| Route tests: cron secret, NOT_CONFIGURED, configured run | Covered |
| Compliance: webhook handshake/signature, data deletion, deauthorize | Covered |
| Live Meta Graph calls | **Not tested** (needs real app + Page) |

## Migrations (deploy in order, `prisma migrate deploy`)
1. `20261111070000_social_meta_foundation`
2. `20261111160000_social_publishing`
3. `20261111190000_social_scheduling`
4. `20261111210000_social_analytics`
5. `20261111230000_meta_compliance` (adds `MetaDeletionRequest`)

Run `prisma generate` after stopping `next dev` (engine DLL lock on Windows).

## Environment
`META_APP_ID`, `META_APP_SECRET`, `META_GRAPH_VERSION` (e.g. `v26.0`, no default), `SOCIAL_TOKEN_ENCRYPTION_KEY` (32-byte base64; back up – losing it forces reconnect), `META_WEBHOOK_VERIFY_TOKEN`, `CRON_SECRET`, `NEXT_PUBLIC_SITE_URL`, `NEXTAUTH_URL`.

## Crons (`vercel.json`)
`/api/cron/social` (every 5 min), `/api/cron/social-insights` (every 3 h), `/api/cron/social-health` (daily 06:00). All need `Authorization: Bearer CRON_SECRET`; return `NOT_CONFIGURED` when Meta env missing.

## Public Meta endpoints
- `GET/POST /api/meta/webhook` – verify token handshake; POST needs valid `X-Hub-Signature-256`, 256 KB cap, rate limited; acknowledges only, changes no state.
- `POST /api/meta/data-deletion` – verifies `signed_request` (HMAC-SHA256); revokes connections/accounts, wipes tokens, stores only a hash of the Meta user id; returns status URL + confirmation code.
- `POST /api/meta/deauthorize` – same cleanup.
- `/data-deletion` – public instructions + status by code.

## Security review
- Tokens AES-256-GCM, per-account context binding; tamper-tested.
- `appsecret_proof` on Graph calls; tokens never returned to the browser.
- Admin routes: admin session + origin/CSRF check + DB rate limit.
- Crons: constant secret check; unset secret never authorizes.
- Webhook/deletion: signature verified before any work; 503 if app secret missing.
- Price-change block, approval gate, duplicate guard, daily limit, worker lease all retained.

## Known limitations / risks
1. Insights metric names unverified live; Facebook impression metrics were deprecated late 2025 (`post_media_view` replaces). Verify against dashboard version before Wave 2.
2. Insights scopes need App Review; connections made before Phase 6 must reconnect to grant them.
3. Campaign spend is manual and lifetime (no daily breakdown).
4. Delivery-dispute refunds are not deducted from net revenue.
5. Unique visitors are summed per post (can overcount).
6. `retry` on an APPROVED post behaves like publish (harmless, guarded by same checks).
7. Webhook events are logged only; no processing of Page events.
8. No Meta API mocks in CI beyond client unit tests.

## Before launch
Staging smoke test with a real test Page + IG account (see launch checklist). Do not enable insights cron until Wave 2 approval.
