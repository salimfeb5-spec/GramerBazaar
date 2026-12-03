# GramerBazaar

**gramerbazaar.com** — Bangladesh's online village marketplace (*gramer bazaar* = "the village market").
A multi-vendor marketplace built with Next.js 16, TypeScript, PostgreSQL (Neon) and Prisma.

GramerBazaar was created from the myUSAbazaar codebase and is a **fully independent project**:
its own GitHub repository, Vercel project, Neon database (`GramerBazaar`), credentials and customers.
Nothing in this repository may point at myUSAbazaar infrastructure — see *Isolation* below.

## What is adapted for Bangladesh

| Area | GramerBazaar default | Where |
|---|---|---|
| Currency | Taka, `BDT`, shown as `৳` with `en-BD` grouping | `src/lib/market.ts`, `src/lib/currency.ts` |
| Country / addresses | `BD` default; 8 divisions + 64 districts; postal code optional | `src/lib/address-regions.ts`, `src/lib/vendor-shipping-address.ts` |
| Time zone | `Asia/Dhaka` (BST) for admin, vendor and email timestamps | `src/lib/market.ts` |
| Payments | Cash on delivery **on by default**; Stripe only when keys are set; PayPal/Venmo off (PayPal does not settle BDT) | `src/lib/checkout-payment-config.ts`, `src/lib/paypal.ts` |
| Shipping | Courier-style rates: inside Dhaka ৳70, outside Dhaka ৳130, +৳20 per extra kg (env-configurable) | `src/lib/internal-shipping.ts` |
| Couriers | Pathao, Steadfast, RedX, Paperfly, Sundarban, SA Paribahan, eCourier, Bangladesh Post (manual tracking) | `src/lib/carriers.ts`, `src/components/VendorShipmentForm.tsx` |
| Branding & SEO | GramerBazaar name, logo, OG image, Bangladesh copy, `en_BD` locale | `src/lib/seo.ts`, `public/` |
| Database defaults | New migration sets currency/country column defaults to `BDT`/`BD` | `prisma/migrations/20261207000000_gramerbazaar_bangladesh_defaults` |

The market can be retuned with `NEXT_PUBLIC_MARKET_CURRENCY`, `NEXT_PUBLIC_MARKET_LOCALE`,
`NEXT_PUBLIC_MARKET_COUNTRY` and `NEXT_PUBLIC_MARKET_TIMEZONE`.

Features inherited unchanged (dormant until configured): vendor portal and payouts, returns and
disputes, affiliates, marketing/email automation, Meta/X social auto-posting, web push, AI
assistant, Google Merchant feed, EasyPost (US) tracking, CJ dropshipping (blocked while the
currency is BDT because CJ prices in USD).

## Isolation from myUSAbazaar

- `.env*` files and `.vercel/` are never committed (`.gitignore`, `.vercelignore`).
- `scripts/guard-database.mjs` runs before every build and migration and **fails** if any database
  URL points at the myUSAbazaar database (matched by hashed Neon endpoint ID).
- Create a **new** Vercel project for this repository. Do not link this folder to the
  `my-us-abazaar` Vercel project.
- Use new keys for everything (Auth secret, Google/Facebook OAuth apps, SMTP, Stripe, Cloudinary,
  OpenAI, Meta, VAPID). Do not copy myUSAbazaar values.

## Local development

```bash
npm ci
cp .env.example .env      # fill in GramerBazaar values only
npm run db:deploy         # applies committed migrations to the GramerBazaar database
npm run db:seed           # optional starter categories/products
npm run dev
```

Checks: `npm run typecheck`, `npm run lint`, `node --import tsx --test $(git ls-files '*.test.ts' '*.test.tsx' '*.test.mjs')`.

## Deployment

See [`docs/vercel-preview-setup.md`](docs/vercel-preview-setup.md). Work happens on feature branches
and is tested on **Vercel Preview** deployments; `main` is the production branch and is only
updated after preview testing.

The detailed feature reference inherited from the original codebase is in
[`docs/feature-reference.md`](docs/feature-reference.md).
