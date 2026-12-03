# Meta App Review Checklist

Platform-owned Facebook Page + Instagram Business account only. No shopper Meta data is collected.

## Submit in two waves (keep review small)

**Wave 1 (publishing) – required:**
| Permission | Used for | Where in app |
|---|---|---|
| `pages_show_list` | List Pages the admin manages so they can pick one | Admin > Social > Connect |
| `pages_manage_posts` | Publish approved posts to the Page | Admin > Social > Posts (Publish / scheduler) |
| `pages_read_engagement` | Read Page info + permalink of our posts | Post status, permalink backfill |
| `instagram_basic` | Read linked IG Business account id/username | Account discovery |
| `instagram_content_publish` | Publish approved image posts to IG | Admin > Social > Posts |

**Wave 2 (analytics) – after Wave 1 works:** `read_insights`, `instagram_manage_insights`
(Admin > Social > Analytics > Refresh insights). The app works without them; insights are skipped.

## Before submitting
- [ ] App type Business; app icon 1024x1024, category, contact email
- [ ] Business Verification complete (see business-verification checklist)
- [ ] Privacy Policy URL: `{SITE}/info/privacy` (has Facebook/Instagram section)
- [ ] Data Deletion Callback URL: `{SITE}/api/meta/data-deletion` (instructions page `{SITE}/data-deletion`)
- [ ] Deauthorize Callback URL: `{SITE}/api/meta/deauthorize`
- [ ] Valid OAuth Redirect URI: `{SITE}/api/admin/social/meta/callback`
- [ ] Webhook callback `{SITE}/api/meta/webhook` + `META_WEBHOOK_VERIFY_TOKEN` verified in dashboard
- [ ] Terms of Service URL set
- [ ] Production env vars set: `META_APP_ID`, `META_APP_SECRET`, `META_GRAPH_VERSION` (version shown in dashboard), `SOCIAL_TOKEN_ENCRYPTION_KEY`, `META_WEBHOOK_VERIFY_TOKEN`
- [ ] HTTPS live domain; reviewers can log in (give a test admin account + instructions)
- [ ] Test Page + IG Business account linked to it; reviewer added as app tester/role
- [ ] Sample approved product with image available to post

## Screencast (per permission, one continuous video, English captions)
1. Admin logs in, opens Social settings, clicks **Connect Meta** (OAuth dialog showing requested scopes).
2. Accounts list shows discovered Page + IG (`pages_show_list`, `instagram_basic`).
3. Create draft from product, submit, approve (shows approval workflow).
4. **Publish now** -> post appears on the Facebook Page (`pages_manage_posts`) and Instagram (`instagram_content_publish`).
5. Post shows permalink/status in the queue (`pages_read_engagement`).
6. Wave 2: Analytics dashboard with reach/engagement numbers (`read_insights`, `instagram_manage_insights`).
7. Show **Disconnect** and the data-deletion page.

## Reviewer notes text
"GramerBazaar is a marketplace. Admin staff publish marketing posts for products to the company's own Facebook Page and Instagram Business account. Every post requires explicit admin approval. We do not access end-user or customer Meta data. Tokens are stored AES-256-GCM encrypted."

## Common rejection causes
- Screencast missing a permission's use -> show each one.
- Privacy policy / deletion URL not reachable or generic.
- Permission requested but unused (do not request extras).
- Business Verification incomplete.
