# Social Marketing – Launch Checklist

## 1. Deploy
- [ ] Stop local `next dev`; `npx prisma generate`
- [ ] `npx prisma migrate deploy` (5 social migrations, see readiness report)
- [ ] Set env vars: `META_APP_ID`, `META_APP_SECRET`, `META_GRAPH_VERSION`, `SOCIAL_TOKEN_ENCRYPTION_KEY`, `META_WEBHOOK_VERIFY_TOKEN`, `CRON_SECRET`, `NEXT_PUBLIC_SITE_URL`, `NEXTAUTH_URL`
- [ ] Back up `SOCIAL_TOKEN_ENCRYPTION_KEY` in a secret manager
- [ ] Confirm `vercel.json` crons registered (social, social-insights, social-health)

## 2. Meta app
- [ ] Callbacks set: OAuth redirect, webhook (+ verify token), data deletion, deauthorize
- [ ] Privacy policy `/info/privacy` and `/data-deletion` publicly reachable
- [ ] Business Verification approved
- [ ] App Review Wave 1 approved (5 publishing scopes); app switched to Live mode

## 3. Staging smoke test (real test Page + IG)
- [ ] Connect Meta; Page + IG discovered; health = ACTIVE
- [ ] Draft -> submit -> approve -> Publish now on Facebook; permalink saved
- [ ] Same on Instagram (image URL publicly fetchable: `/api/social/image/[productId]`)
- [ ] Schedule a post 10 min ahead; cron publishes it exactly once
- [ ] Change product price after approval -> publish blocked, re-approval required
- [ ] Click `/m/[code]` house link: no affiliate cookie overwritten; affiliate link keeps attribution
- [ ] Place test order from social click -> conversion shows in analytics; refund reduces net revenue
- [ ] Disable account -> publishing blocked
- [ ] Webhook "Test" button in dashboard returns 200
- [ ] Deauthorize/data-deletion test from dashboard completes; tokens wiped

## 4. Go live
- [ ] Set conservative daily limit (e.g. 3/day/account)
- [ ] Approve first posts manually; watch queue for FAILED/UNKNOWN
- [ ] Monitor health cron results; reconnect accounts marked NEEDS_ATTENTION
- [ ] After Wave 2 approval: reconnect Meta to grant insights scopes, verify metric names, enable insights refresh

## 5. Rollback
- Switch social off in Admin > Social > Settings (stops worker publishing).
- Remove cron entries or unset `META_APP_SECRET` (crons return NOT_CONFIGURED).
- Disconnect Meta in admin (revokes stored tokens).
