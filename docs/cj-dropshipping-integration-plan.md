# CJ Dropshipping Integration — Implementation Plan (Phase 1)

Status: **FINAL — business rules agreed 2026-11-28. Coding starts only on the owner's go-ahead.**
Business model: Customer → myUSAbazaar (product page, cart, checkout, payment, confirmation, tracking) → CJ API (hidden backend) → CJ **USA** warehouse → Customer.

---

## 0. Agreed business rules

| # | Rule | Default | Changeable in Admin |
|---|---|---|---|
| R1 | Selling price = (CJ product cost + estimated CJ shipping to the customer) × (1 + markup) | **Markup 40%** → $20 + $5 = $25 × 1.40 = **$35.00** | Yes: presets 10 / 15 / 20 / 30 / 40 / 50% or a custom value |
| R2 | Shipping is included in the price; customers see **Free Shipping**. No live CJ quote at checkout in Phase 1 | Shipping included = ON | — |
| R3 | **USA warehouses only.** Import only products with available stock in a CJ US warehouse; use US stock and US freight when a product also exists in China | Allow non-USA warehouses = **OFF** | Yes (Phase 2 switch) |
| R4 | CJ orders are **created automatically, unpaid**, after the customer pays. **No money moves to CJ without an admin clicking Pay** | Auto approve & auto pay = **OFF** | Switch exists, OFF in Phase 1 |
| R5 | All CJ products belong to the vendor **"myUSAbazaar Official Store"**; that vendor gets **no Stripe/PayPal payout**. Customer total − CJ cost = platform revenue | — | — |
| R6 | Customers never see CJ: no name, links, URLs, product pages, checkout, branding, product IDs, warehouse names or locations, supplier info, costs or markup | — | — |
| R7 | Admin-only "Product source" indicator: **Local Vendor** / **CJ Dropshipping** | — | — |

## 1. What I reviewed (and what it means for CJ)

| Area | Finding | Design consequence |
|---|---|---|
| Deploy | Next.js 16 / Prisma 6 / Neon Postgres / Vercel; `vercel-build` runs `scripts/vercel-migrate.mjs` (migrations apply on deploy) | One additive Prisma migration |
| **Product** | `price` (customer price), `vendorPrice`, `wholesaleCost`, `stock`, `image`/`images[]`, `sku` (unique, shown to customers), weight/dimension + unit fields, `shippingIncluded`, `approvalStatus`, `status`, `brand` | CJ products are normal Product rows. **No Product columns added.** `sku` gets a myUSAbazaar SKU (existing `allocate_product_sku`), never the CJ SKU |
| **ProductVariant** | `stock`, `sku`, `attributes` JSON, `priceAdjustment` | CJ variants map 1:1. The per-variant price difference goes in `priceAdjustment` |
| ProductMedia | Images served from `/api/products/:id/media/:mediaId` | CJ images are downloaded and re-hosted, because CJ image URLs contain the CJ domain (R6) |
| **Vendor** | `userId @unique` → needs a User; payout fields; `name`, `slug` shown on the storefront | Official Store = Vendor + an internal admin-owned User; `isApproved` true |
| **Order / OrderItem** | `OrderItem.vendorId`, `productVariantId`, `unitPrice`, `marketplaceFee`, `vendorEarnings`; ship-to fields on Order | CJ order built from the Official Store lines plus the Order address |
| **Checkout** | `/api/checkout` + `checkout-shipping.ts`: one box per vendor; `shippingIncluded = true` → $0 | With R2, **checkout code is untouched**. Build-time check: confirm the unit price comes from `Product.price` and is not recomputed from `vendorPrice` |
| **Shipping** | `Shipment` per (order, vendor) with `trackingNumber`, `carrier`, `trackingUrl`, status + `ShipmentTrackingEvent`; EasyPost tracker; delivery workflow moves order status | CJ tracking writes into the existing Official Store Shipment, so the customer tracking page, emails and the order-status workflow work unchanged |
| Payment completion | Stripe webhook and `completeExternalPaidOrder` (PayPal/Venmo) have a single "newly paid" point | Hook point for creating the unpaid CJ order |
| Payouts | `allocateVendorPayouts` creates a HELD payout per vendor | Guard: skip the Official Store vendor (R5) |
| Secrets / jobs | `social-crypto.ts` (AES-256-GCM, context-bound), `runAfterResponse`, daily crons with `CRON_SECRET` | Same patterns, separate key `CJ_TOKEN_ENCRYPTION_KEY` |
| Public data feeds | Product JSON-LD, sitemap, Google Merchant feed, `/vendors/[slug]` | Verified to carry no CJ data (they only read Product fields, which hold no CJ data) |

## 2. CJ API facts used (researched 2026-11-28, developers.cjdropshipping.com)

- **Auth:** `POST /api2.0/v1/authentication/getAccessToken` `{apiKey}` → `openId`, `accessToken`, `accessTokenExpiryDate`, `refreshToken`, `refreshTokenExpiryDate` (both currently 180 days). `POST /authentication/refreshAccessToken` `{refreshToken}`. `POST /authentication/logout`. Header `CJ-Access-Token`.
- **Limits:** 1 request/second per account. Repeated token requests within 24 h return the cached token.
- **Products:** `GET /product/listV2` (keyword, country filter; `/product/list` is deprecated), `GET /product/query?pid=` (name, description, images, weights, `variants[]` with `vid`/`variantSku`/`variantSellPrice`/`variantKey`/`variantImage`, `inventories[]` per country). Exact variant and inventory query paths are confirmed while building step 2.
- **Freight:** `POST /logistic/freightCalculate` → `logisticName`, `logisticPrice`, `logisticAging` (delivery days). Used at import to estimate US-to-US shipping and delivery time.
- **Orders:** `POST /shopping/order/createOrderV2` with **`payType: 3` (create only, no payment)**, `fromCountryCode: "US"`, customer address, `products[{vid, quantity, storeLineItemId}]`, `isSandbox` for tests. Pay later with the **Pay Balance V2** endpoint. Also `confirmOrder`, `deleteOrder` (only CREATED / IN_CART), `getOrderDetail` (`orderStatus`, `trackNumber`, `logisticName`). Statuses: CREATED → IN_CART → UNPAID → UNSHIPPED → SHIPPED → DELIVERED / CANCELLED.
- **Webhooks:** `POST /webhook/set` (product, stock, order, logistics). Header `sign` = Base64(HMAC-SHA256(key = openId, message = raw body)). Must return 200 within 3 s. **No retries**, and repeated failures auto-close the subscription → daily reconciliation required.

## 3. Customer concealment (R6) — how it is enforced

1. **Images** downloaded and re-hosted. No `cjdropshipping` URL is ever stored on Product.
2. **Description sanitized at import:** remove links, URLs, emails, "CJ" / "CJdropshipping" / supplier mentions and CJ HTML; keep text, lists and basic formatting. The admin can edit before publishing.
3. **Our own SKU and slug.** CJ `pid`, `vid` and SKUs are stored only in admin-only link tables.
4. **Brand** = "myUSAbazaar"; vendor shown = "myUSAbazaar Official Store".
5. **Tracking:** customers see the real carrier (USPS / UPS / FedEx from CJ's `trackingProvider`) and that carrier's tracking URL. When CJ only returns a CJ service name such as "CJPacket", the carrier shows as **"Standard Shipping"** and tracking events are shown on our tracking page, never a CJ link.
6. **No customer-facing API returns CJ fields.** CJ data lives only in `Cj*` tables, which only admin routes read.
7. **Automated check:** a test scans an imported product's public page HTML, JSON-LD and the merchant feed entry for "cj", "cjdropshipping", the CJ pid/vid and CJ image hosts. It must find none.

## 4. Database changes (one migration, new tables only — nothing existing is altered)

```prisma
/// Singleton (id = "default"). Secrets encrypted with CJ_TOKEN_ENCRYPTION_KEY (AES-256-GCM).
model CjConnection {
  id                    String    @id @default("default")
  apiKeyEnc             String?
  apiKeyLast4           String?
  accessTokenEnc        String?
  refreshTokenEnc       String?
  accessTokenExpiresAt  DateTime?
  refreshTokenExpiresAt DateTime?
  openIdEnc             String?   // webhook signature key
  status                String    @default("DISCONNECTED") // CONNECTED | ERROR | DISCONNECTED
  lastError             String?
  lastCheckedAt         DateTime?
  officialVendorId      String?   @unique
  enabled               Boolean   @default(false)          // module on/off (plus env kill switch)
  markupPercent         Decimal   @default(40) @db.Decimal(5, 2)
  allowNonUsWarehouses  Boolean   @default(false)
  autoApproveAndPay     Boolean   @default(false)
  webhooksRegisteredAt  DateTime?
  updatedAt             DateTime  @updatedAt
}

/// Admin-only link: one myUSAbazaar Product ↔ one CJ product.
model CjProductLink {
  id                 String    @id @default(cuid())
  productId          String    @unique
  product            Product   @relation(fields: [productId], references: [id], onDelete: Cascade)
  cjPid              String    @unique
  cjProductSku       String?
  warehouseCountry   String    // "US" in Phase 1
  warehouseInfo      Json?     // warehouse names/areas/stock (admin only)
  cjProductCost      Decimal   @db.Decimal(12, 2)  // lowest/base variant cost
  estShippingCost    Decimal   @db.Decimal(12, 2)
  logisticName       String?   // CJ service used for orders
  deliveryDaysMin    Int?
  deliveryDaysMax    Int?
  markupPercentUsed  Decimal   @db.Decimal(5, 2)
  priceLocked        Boolean   @default(false)     // admin edited price manually → sync won't overwrite
  lastSyncedAt       DateTime?
  syncStatus         String    @default("OK")      // OK | CHANGED | OUT_OF_STOCK | REMOVED_ON_CJ | ERROR
  importedById       String?
  importedAt         DateTime  @default(now())
  variants           CjVariantLink[]
}

model CjVariantLink {
  id               String          @id @default(cuid())
  productLinkId    String
  productLink      CjProductLink   @relation(fields: [productLinkId], references: [id], onDelete: Cascade)
  productVariantId String?         @unique  // null for single-variant products
  productVariant   ProductVariant? @relation(fields: [productVariantId], references: [id], onDelete: SetNull)
  cjVid            String          @unique
  cjVariantSku     String?
  cjCost           Decimal         @db.Decimal(12, 2)
  usStock          Int             @default(0)
  weightGrams      Int?
  @@index([productLinkId])
}

/// One per myUSAbazaar order that contains CJ items.
model CjOrder {
  id              String    @id @default(cuid())
  orderId         String    @unique
  order           Order     @relation(fields: [orderId], references: [id], onDelete: Cascade)
  cjOrderId       String?   @unique
  status          String    @default("QUEUED")
  // QUEUED → CREATED (unpaid in CJ) → APPROVED → PAID → PROCESSING → SHIPPED → DELIVERED
  //        ↘ NEEDS_ATTENTION (create/pay failed)   ↘ CANCELLED
  cjStatus        String?   // raw CJ orderStatus
  customerAmount  Decimal   @db.Decimal(12, 2)  // what the customer paid for the CJ lines
  cjCost          Decimal?  @db.Decimal(12, 2)  // CJ order amount (products + postage)
  logisticName    String?
  trackingNumber  String?
  carrier         String?
  isSandbox       Boolean   @default(false)
  approvedAt      DateTime?
  approvedById    String?
  paidAt          DateTime?
  paidById        String?
  cancelledAt     DateTime?
  attempts        Int       @default(0)
  lastError       String?
  lastSyncedAt    DateTime?
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt
  @@index([status])
}

/// Sync logs + API error logs + auth/webhook events (dashboard reads these).
model CjLog {
  id        String   @id @default(cuid())
  kind      String   // AUTH | IMPORT | INVENTORY_SYNC | PRODUCT_SYNC | ORDER | PAYMENT | TRACKING | WEBHOOK | API_ERROR
  level     String   // INFO | WARN | ERROR
  message   String
  ref       String?  // productId / orderId / cjPid / cjOrderId
  detail    Json?    // never contains secrets
  actorId   String?
  createdAt DateTime @default(now())
  @@index([kind, createdAt])
  @@index([level, createdAt])
}

/// Webhook idempotency (CJ may send the same message more than once).
model CjWebhookEvent {
  id          String    @id     // messageId, or a hash of the body when there is none
  topic       String
  receivedAt  DateTime  @default(now())
  processedAt DateTime?
  error       String?
}
```

Back-relations added to existing models are Prisma-only (no SQL column change): `Product.cjLink`, `ProductVariant.cjVariantLink`, `Order.cjOrder`.
New environment variables: `CJ_TOKEN_ENCRYPTION_KEY` (required) and `CJ_INTEGRATION_ENABLED` (optional kill switch; `false` disables the module everywhere).

## 5. Module layout (separate, switchable)

```
src/lib/cj/
  config.ts          isCjEnabled() = env switch AND CjConnection.enabled
  crypto.ts          encrypt/decrypt with CJ_TOKEN_ENCRYPTION_KEY
  client.ts          base URL, CJ-Access-Token, 1 req/s queue, retry on 429/402/406, API_ERROR logging
  auth.ts            connect, auto-refresh (7 days before expiry or on auth error), test, disconnect
  pricing.ts         sellingPrice = round2((cost + shipping) × (1 + markup/100)); pure + unit-tested
  catalog.ts         search (listV2), detail, US inventory, freight estimate
  sanitize.ts        description cleaning + concealment checks
  import.ts          idempotent import/update → Product, ProductVariant, ProductMedia, link rows
  sync.ts            inventory sync, price/product sync
  orders.ts          create unpaid CJ order, approve, pay (Pay Balance V2), cancel, resync
  webhook.ts         signature verify, idempotency, dispatch by topic
  tracking.ts        CJ tracking → Shipment / events → existing delivery workflow
  official-store.ts  ensure the "myUSAbazaar Official Store" user + vendor
```

**Touch points in existing code** (each a few lines, each a no-op when the module is off):
1. Stripe webhook "newly paid" branch and `completeExternalPaidOrder` → `runAfterResponse(() => queueCjOrder(orderId))`. Only orders with Official Store items linked to CJ do anything.
2. `allocateVendorPayouts` → skip the Official Store vendor (R5). Other vendors are unaffected.
3. Admin navigation → "CJ Dropshipping" link. Admin products list → "Product source" badge (R7).
4. Product page → delivery estimate line from `CjProductLink.deliveryDaysMin`/`deliveryDaysMax`, shown as "Estimated delivery: 3–5 business days" with no warehouse details. **This is the only customer-facing change**, and it falls back to the current display when there is no estimate.
5. `vercel.json` → one daily cron, `/api/cron/cj-sync`.

**Not touched:** checkout, cart, Stripe, PayPal, shipping calculation, vendor pages and flows, local vendors' products and orders.

## 6. Admin pages (ADMIN role only)

| Page | Contents |
|---|---|
| `/admin/cj` Dashboard | Connected status · token status + expiry dates · module on/off · imported products count · CJ orders by status (Awaiting approval / Paid / Shipped / Needs attention) · CJ wallet balance · recent sync logs · API error logs |
| `/admin/cj/settings` | API key field (write-only, shows last 4 characters) · Connect / **Test Connection** / Disconnect · enable module · **markup** (presets 10/15/20/30/40/50% or custom) with a live example · Allow non-USA warehouses (OFF) · Auto approve & auto pay (OFF, with a warning) · Register webhooks |
| `/admin/cj/import` | Keyword search · filters: **warehouse country (default USA)**, **USA inventory only (default ON)** · results show image, title, CJ cost, US stock, warehouse location · product preview: variants, per-variant cost and US stock, estimated shipping, delivery days, **computed selling price** · select → Import |
| `/admin/cj/products` | Imported products: source, CJ cost, shipping, price, margin, US stock, warehouse, last sync, sync status · **Sync inventory** / **Sync product & price** (selected or all) · lock price |
| `/admin/cj/orders` | **Order Number · Customer Name · CJ Order ID · Product(s) · Amount Paid by Customer · CJ Cost · Estimated Profit · Status · Tracking** · actions: **Approve**, **Pay CJ Order** (confirmation dialog showing the amount), **Cancel**, **Resync status** |

## 7. API routes

Admin (all require an ADMIN session plus the existing `protectMutation` CSRF/rate guard):
- `POST /api/admin/cj/connection` · `POST /api/admin/cj/connection/test` · `DELETE /api/admin/cj/connection` · `PATCH /api/admin/cj/settings`
- `GET /api/admin/cj/catalog/search` · `GET /api/admin/cj/catalog/[pid]` · `POST /api/admin/cj/import`
- `POST /api/admin/cj/sync` (`{ scope: "inventory" | "product" | "all", productIds? }`)
- `POST /api/admin/cj/orders/[id]/approve` · `/pay` · `/cancel` · `/resync`
- `POST /api/admin/cj/webhooks/register`

Machine:
- `POST /api/cj/webhook` — public URL, rejects bad signatures, answers 200 within 3 s, processes after the response
- `GET /api/cron/cj-sync` — `CRON_SECRET`, daily: refresh token if due, create any QUEUED CJ orders, resync open orders and tracking, sync inventory

## 8. Flows

**Import**
search → detail → require US-warehouse stock > 0 (R3) → freight estimate US→US for 1 unit with the fastest service → price (R1) → sanitize description, download images → upsert Product (vendor = Official Store, our SKU, `shippingIncluded = true`, `approvalStatus = APPROVED`, `status = ACTIVE`, `brand = "myUSAbazaar"`, weight in grams, `wholesaleCost` = CJ cost, `vendorPrice` = price) + ProductVariants (attributes from `variantKey`, `priceAdjustment` = variant price − base price, stock = US stock) + link rows → log IMPORT. Re-importing a `cjPid` updates the existing product, never duplicates it.

**Customer pays → CJ order (unpaid)**
1. Order becomes PAID (existing code).
2. Hook: if the order contains CJ-linked Official Store items, create `CjOrder` (unique per order, so no duplicates) with status QUEUED.
3. `createOrderV2` with `payType 3`, our order number, the customer's address, `fromCountryCode US`, the link's `logisticName`, and `storeLineItemId` = OrderItem id.
4. Save `cjOrderId` and `cjCost`; status CREATED ("Awaiting approval"); admin notification. On failure → NEEDS_ATTENTION + notification (the daily cron retries).
5. The Official Store Shipment stays PENDING. The customer sees the normal "Processing" status.

**Admin approves and pays**
Approve (records who and when) → **Pay CJ Order** (dialog shows the CJ cost from the wallet) → Pay Balance V2 → PAID → CJ ships.
With "Auto approve & auto pay" ON (future), steps 4→Pay run automatically, but only when CJ cost ≤ customer amount.

**Tracking → customer**
ORDER / LOGISTIC webhook (or the daily resync) → Shipment `trackingNumber`, carrier (concealed per §3), status, events → existing delivery workflow → order SHIPPED / DELIVERED → existing customer emails and tracking page.

**Sync**
- Inventory: STOCK webhook + manual + daily → US stock → `ProductVariant.stock` / `Product.stock`. Zero stock → sold out through existing stock checks.
- Product & price: manual + daily → new CJ cost or shipping → recompute price with the current markup (unless price-locked), update variants, flag REMOVED_ON_CJ (product hidden), log changes.

**Cancel:** allowed while CJ status is CREATED / IN_CART (CJ `deleteOrder`). After payment, cancelling happens on the CJ side; the admin is shown that. Customer refunds use the existing refund tools (no automatic refunds).

## 9. Test plan

| # | Test | Method | Spends money? |
|---|---|---|---|
| T1 | Authentication | Connect with your key (you paste it), Test Connection, simulate an expired token → auto refresh | No |
| T2 | Product import | Search → import 2 US-warehouse products with variants. Check the product page: price (= formula), Free Shipping, delivery estimate, images re-hosted, variants, stock, vendor = Official Store, **concealment scan passes** | No |
| T3 | Inventory sync | Manual sync; compare with CJ; signed STOCK webhook replay | No |
| T4 | Order creation | Order paid through the real checkout code with CJ `isSandbox = 1` → CJ order created **unpaid**, CJ Order ID saved, appears in CJ Orders with profit | No |
| T5 | Approve / Pay / Cancel / Resync | On the sandbox order. Pay is exercised only in sandbox | No |
| T6 | Tracking | Signed ORDER + LOGISTIC webhook replays + resync → Shipment, order status, customer tracking page (no CJ text) | No |
| T7 | Regression | `tsc`, existing tests, a live checkout with a local-vendor product, payout allocation for a normal vendor unchanged | No |
| T8 | Live end-to-end | One real low-cost order; you click Pay | **Yes, your decision** |

## 10. What you need to do

1. Vercel → Environment Variables: add `CJ_TOKEN_ENCRYPTION_KEY`. Generate it with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
2. Paste your CJ API key into `/admin/cj/settings` yourself. I won't type or see it.
3. Keep the CJ wallet funded before paying orders.
4. Let me confirm deployments: sign in to Vercel in the browser pane, or report each deploy result. Note: the last push, `efd3e31` (vendor Sell-flow fix), has not appeared on the live site, so that build may have failed.

## 11. Known limitations (Phase 1)

- **No live shipping quote at checkout.** Shipping is estimated at import and refreshed by product sync, so a CJ freight increase lowers margin until the next sync.
- **CJ webhooks are not retried.** The daily cron reconciles, so worst case a 24 h delay in tracking or stock (Vercel daily cron; hourly needs a plan that allows it).
- **1 request/second CJ limit:** a full sync of N products takes about 2N seconds; fine for hundreds of products.
- **Returns and disputes with CJ** are handled manually in CJ. Customer returns still use the existing myUSAbazaar return flow.
- **Mixed carts** (CJ + local vendor) ship as separate packages. This is already how multi-vendor orders work.
- **Paid-in-CJ cancellations** must be requested inside CJ.

## 12. Build order (after go-ahead)

1. Migration · `lib/cj` client/auth/crypto · Settings page · Test Connection → **T1**
2. Official Store · pricing · search/import UI · concealment → **T2**
3. Sync + daily cron → **T3**
4. Payment hook · payout guard · CJ Orders page with Approve/Pay/Cancel/Resync → **T4, T5**
5. Webhooks + tracking → **T6**
6. Dashboard + logs · regression · final report → **T7** (T8 on your OK)
