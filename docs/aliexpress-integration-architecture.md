# AliExpress integration: architecture (ready to build on API approval)

Status: design only, nothing implemented. AliExpress Dropshipping developer application submitted on 2026-11-30 and under review.
Goal: AliExpress becomes a second supplier next to CJ Dropshipping. Customers stay on GramerBazaar, pay through the existing Stripe and PayPal checkout, and never see a supplier.

---

## 1. Principles

1. **CJ keeps running unchanged.** No CJ table, route or live CJ data is modified. AliExpress is added alongside.
2. **Supplier-agnostic core, supplier-specific adapters.** Everything that is not "how do I talk to this supplier" is shared: import pipeline, image hosting, pricing, duplicate detection, order fan-out, tracking → Shipment, admin UI, emergency stop.
3. **Same safety rules as CJ:**
   - USA warehouse by default.
   - Admin approval before any supplier is paid.
   - No supplier data on the storefront.
   - Kill switch plus emergency stop.
   - Audit log.
   - Secrets encrypted at rest.
4. **All customer money stays in the existing Stripe and PayPal accounts.** Products belong to the marketplace-owned **GramerBazaar Official Store** (`Vendor.isMarketplaceOwned = true`), so there are no vendor payouts. The admin pays suppliers from supplier-side funds.
5. **All imported images go to Cloudinary** for both suppliers. This takes image bytes out of the Neon database.

---

## 2. Component overview

```
                         ┌───────────────── shared supplier core (new) ──────────────────┐
 Admin "Dropshipping" ──►│ import pipeline · pricing · sanitize · Cloudinary image store  │
  (CJ tab, AliExpress)   │ duplicate index · order fan-out · tracking → Shipment · jobs   │
                         └──────────────┬───────────────────────────────┬────────────────┘
                                        │ SupplierAdapter               │ SupplierAdapter
                               ┌────────▼────────┐             ┌────────▼──────────┐
                               │ CJ adapter      │             │ AliExpress adapter │
                               │ (wraps existing │             │ (new: OAuth, HMAC  │
                               │  src/lib/cj/*)  │             │  signing, ds.* API) │
                               └─────────────────┘             └────────────────────┘
 Checkout (unchanged) → order paid → onOrderPaid hooks → CJ queue (existing) + AliExpress queue (new)
```

### 2.1 `SupplierAdapter` interface (`src/lib/suppliers/types.ts`)

```ts
type SupplierCode = "CJ" | "ALIEXPRESS";

interface SupplierAdapter {
  code: SupplierCode;
  capabilities: {
    usWarehouseFilter: "native" | "derived";        // CJ: native countryCode filter; AE: derived per SKU
    payByApi: boolean;                              // CJ: true (admin click); AE: false (pay on aliexpress.com)
    webhooks: boolean;                              // CJ: true; AE: poll (until AE message push is confirmed)
    splitOrdersBySeller: boolean;                   // AE: one supplier order per AliExpress store
  };
  search(q: SearchQuery): Promise<SearchPage<SupplierListing>>;
  getProduct(id: string, shipTo: "US"): Promise<SupplierProduct>;    // variants, images, attributes, ships-from per SKU
  getStockAndPrice(id: string): Promise<SupplierStockPrice>;         // for sync jobs
  quoteShipping(items: SupplierLine[], to: Address): Promise<ShippingQuote[]>;
  createOrder(order: SupplierOrderDraft): Promise<SupplierOrderRef[]>; // unpaid
  getOrder(ref: string): Promise<SupplierOrderStatus>;
  getTracking(ref: string): Promise<SupplierTracking | null>;
}
```

The CJ adapter is a thin wrapper over the existing `src/lib/cj/catalog.ts`, `orders.ts` and `sync.ts`. CJ keeps its own tables, queue and pages; the wrapper is only used by shared features (duplicate check, Dropshipping hub).

---

## 3. AliExpress adapter (`src/lib/suppliers/aliexpress/*`)

Every method name below must be confirmed against the API list granted to the approved app before use.

| Concern | Design |
|---|---|
| Gateway | `ALIEXPRESS_API_BASE_URL` (default `https://api-sg.aliexpress.com`), `/sync` for business calls, `/rest` for auth |
| Request signing | HMAC-SHA256 of the sorted params with `ALIEXPRESS_APP_SECRET` (`sign_method=sha256`). Server-side only |
| Authorization | OAuth: the admin clicks **Connect AliExpress**, authorizes on AliExpress with the buyer account, and the callback exchanges `code` for access and refresh tokens (`/auth/token/create`, `/auth/token/refresh`). Tokens are stored encrypted (AES-256-GCM, same scheme as CJ) and refreshed automatically |
| Product details | `aliexpress.ds.product.get` with `ship_to_country=US`, `target_currency=USD`, `target_language=en` |
| Discovery | `aliexpress.ds.text.search` (keyword) and/or `aliexpress.ds.recommend.feed.get` / feed item ids (category and country). The admin can also paste an AliExpress product URL or ID to import |
| Stock and price sync | `aliexpress.ds.product.get` (or `aliexpress.offer.ds.product.simplequery` if granted), scheduled |
| Shipping | `aliexpress.ds.freight.query` with `send_goods_country_code=US` to prove US dispatch, plus delivery days and cost |
| Orders | `aliexpress.ds.order.create` (or `aliexpress.trade.buy.placeorder`): **creates unpaid orders only**. Payment is not available by API |
| Order status | `aliexpress.trade.ds.order.get` |
| Tracking | `aliexpress.logistics.ds.trackinginfo.query` |
| Rate limits | Per-app flow limit, confirmed at approval. Same database lease worker plus throttle as CJ, with the limit configurable |

### 3.1 US-warehouse support ("derived")
The AliExpress API has no confirmed ship-from search filter, so this is checked per product:
1. `ds.product.get` with `ship_to_country=US`, then read each SKU's **Ships From** property. Keep the SKUs whose value is United States.
2. Confirm with `ds.freight.query` (`send_goods_country_code=US`): there must be a US-origin method with a delivery estimate.
3. Store `warehouseCountry` per variant. Default import policy: **US-only SKUs**, same as CJ's "Allow non-USA warehouses = OFF". A product with no US SKU is rejected with a clear reason.
4. Sync re-checks this; if the US SKU disappears, the variant goes to stock 0.

### 3.2 Women's fashion specifics
- Variant mapping: Size and Color go to the existing variant attributes and apparel attributes. Sizes are normalised (XS…5XL, numeric).
- Size chart: extracted from the description where it is in text. Chart images are re-hosted. The admin can edit before publishing.
- **Imports default to Draft** so sizing and description can be reviewed before going live (configurable).

---

## 4. Data model (new tables; existing tables untouched)

```prisma
model SupplierConnection {           // one row per supplier; AliExpress first (CJ keeps CjConnection)
  supplier            String   @id   // "ALIEXPRESS"
  status              String         // NOT_CONNECTED | CONNECTED | ERROR
  enabled             Boolean  @default(false)
  emergencyStop       Boolean  @default(false)
  accessTokenEnc      String?        // AES-256-GCM
  refreshTokenEnc     String?
  accessTokenExpiresAt  DateTime?
  refreshTokenExpiresAt DateTime?
  accountLabel        String?        // e.g. masked buyer login, admin-only
  markupPercent       Decimal  @default(40) @db.Decimal(5,2)
  allowNonUsWarehouses Boolean @default(false)
  importAsDraft       Boolean  @default(true)
  lastCheckedAt DateTime?  lastError String?  updatedAt DateTime @updatedAt
}

model SupplierProductLink {          // AliExpress product ↔ GramerBazaar Product
  id String @id @default(cuid())
  supplier          String                       // "ALIEXPRESS"
  supplierProductId String
  supplierStoreId   String?                      // AE seller (orders split per store)
  productId         String   @unique
  costUsd           Decimal  @db.Decimal(12,2)   // cheapest US SKU
  estShippingUsd    Decimal  @db.Decimal(12,2)
  markupPercentUsed Decimal  @db.Decimal(5,2)
  priceLocked       Boolean  @default(false)
  warehouseCountry  String                       // "US"
  usStockTotal      Int      @default(0)
  syncStatus        String                       // OK | OUT_OF_STOCK | REMOVED | ERROR
  lastSyncedAt DateTime?  lastSyncError String?  salesPaused Boolean @default(false)
  variants SupplierVariantLink[]
  @@unique([supplier, supplierProductId])
}

model SupplierVariantLink {
  id String @id @default(cuid())
  productLinkId     String
  supplierSkuId     String                       // AE sku_id
  skuAttr           String                       // AE sku_attr string needed to place the order
  productVariantId  String?  @unique
  costUsd           Decimal  @db.Decimal(12,2)
  stock             Int
  warehouseCountry  String
  @@unique([productLinkId, supplierSkuId])
}

model SupplierOrder {                // one per (GramerBazaar order × supplier store)
  id String @id @default(cuid())
  supplier String; orderId String; supplierStoreId String?
  supplierOrderId String? @unique
  status String       // QUEUED | CREATING | AWAITING_PAYMENT | PAID | SHIPPED | DELIVERED | CANCELLED | NEEDS_ATTENTION
  customerAmount Decimal @db.Decimal(12,2)
  supplierCost   Decimal? @db.Decimal(12,2)
  lineItems Json; trackingNumber String?; carrier String?
  approvedAt DateTime?; approvedById String?; paidConfirmedAt DateTime?; paidConfirmedById String?
  attentionReason String?; lastError String?; lastSyncedAt DateTime?
  createdAt DateTime @default(now()); updatedAt DateTime @updatedAt
  @@unique([orderId, supplier, supplierStoreId])
}

model SupplierJob { /* same design as CjJob: dedupe key, lease worker, backoff, dead-letter */ }

/// Cross-supplier duplicate index: filled by BOTH CJ and AliExpress imports (CJ backfilled once)
model SupplierDuplicateIndex {
  id String @id @default(cuid())
  supplier String; supplierProductId String; productId String
  imageHash   String           // 64-bit dHash of the main image (hex)
  titleKey    String           // normalised title tokens
  @@unique([supplier, supplierProductId])
  @@index([imageHash])
}
```

All of this ships as one additive migration: new tables only, plus one optional backfill of `SupplierDuplicateIndex` from existing CJ links.

---

## 5. Duplicate prevention (CJ ↔ AliExpress)

Many CJ products come from the same factories as AliExpress listings, so the same item can appear from both suppliers.

| Layer | Rule |
|---|---|
| Same supplier | Hard block: `@@unique([supplier, supplierProductId])`, plus the existing CJ `cjPid` and SKU uniques |
| Cross supplier, exact | Hard block if a CJ link already has the same supplier SKU or barcode, where one is provided |
| Cross supplier, likely | At import, compute a dHash of the main image (sharp, 9×8 grayscale) and normalised title tokens. If the image Hamming distance is ≤ 6, or (≤ 12 and title similarity ≥ 0.6), show "**Possible duplicate of <product>**" with both offers (cost, US stock, delivery days). The admin chooses **Skip**, **Import anyway** (audit-logged), or later **Link as alternate source** (phase 2: one product, two suppliers, cheaper or in-stock source used for fulfilment) |
| Catalog | The Dropshipping hub shows suspected duplicates found by the nightly index job |

---

## 6. Images: Cloudinary for both suppliers

- `src/lib/suppliers/image-store.ts`: download from an allow-listed supplier image host (CJ hosts plus `*.alicdn.com`, `ae01.alicdn.com`, `*.aliexpress-media.com`), validate and re-encode with sharp (strips EXIF and supplier watermark metadata, max 1600 px, WebP), then upload to Cloudinary.
- **Neutral public IDs:** `products/<productId>/<sha1-of-bytes>`, with no supplier name in the path. Delivery: `https://res.cloudinary.com/<your cloud>/image/upload/...`. Customers only ever see your Cloudinary cloud name.
- Stored in the existing `ProductMedia.url` and `publicId`, with `data` left null. The existing media route already redirects to Cloudinary delivery URLs; `isCloudinaryDeliveryUrl()` must be extended from `video/upload` to also accept `image/upload` for the configured cloud.
- CJ imports switch to the same store. An optional one-time job moves existing CJ image bytes from Postgres to Cloudinary, which reduces Neon storage and network use.
- Deleting a product removes its Cloudinary assets (by `publicId` prefix).

---

## 7. Orders and payments

1. The customer pays on GramerBazaar with the existing Stripe or PayPal checkout. **No change.**
2. The payment hook (already exists for CJ) is extended: `onOrderPaidForSuppliers(orderId)` queues CJ lines (existing code) and AliExpress lines (new), grouped **per AliExpress store**. It is database-only and never throws.
3. A worker creates the AliExpress orders: unpaid, with the customer's US address and the chosen US-origin shipping method. Status becomes **AWAITING_PAYMENT**.
4. Admin, in **Dropshipping → Orders**: review cost and profit → **Approve** → **Pay on AliExpress**, which opens the pending order on aliexpress.com. Payment is made there with your AliExpress payment method. The API cannot pay.
5. Sync picks up the paid status (`trade.ds.order.get`). If the order is still unpaid after 24 h, the admin is alerted.
6. Tracking (`logistics.ds.trackinginfo.query`, polled) is written to the **existing Shipment pipeline** with the same customer carrier mapping (USPS, UPS, FedEx, DHL, "Standard Shipping"). The customer gets the existing emails and tracking page.
7. A cancelled or refunded customer order blocks payment and flags the supplier order for cancellation, as with CJ.

Mixed carts (local vendor + CJ + AliExpress) are supported. Each supplier part ships separately with its own tracking.

---

## 8. Sync and jobs

| Job | Schedule | Notes |
|---|---|---|
| AE token refresh | daily cron + on demand | Refresh before expiry; the admin is alerted if re-authorization is needed |
| AE stock and price sync | daily cron (Hobby plan) + manual + after webhooks if AE push is confirmed | Cursor batches within the AE rate limit; US-SKU re-check |
| AE order status and tracking | daily cron + manual Resync; hourly if an external scheduler is added | Pay status, shipment, delivered |
| Duplicate index | nightly | Flags suspected CJ ↔ AE duplicates |
| Image backfill (one-time) | manual | CJ Postgres images → Cloudinary |

One new cron route, `/api/cron/supplier-sync` (Bearer `CRON_SECRET`), is added to `vercel.json`. The CJ cron stays unchanged.

---

## 9. Admin UI

- The menu item **CJ Shipping** becomes **Dropshipping**, with tabs **CJ** (the existing pages, unchanged) and **AliExpress** (new).
- **AliExpress pages:**
  - Settings: Connect / Test / Disconnect, markup, US-only, import as draft
  - Find & import: keyword, category or URL; US-SKU badge; cost, price and delivery; duplicate warnings
  - Imported products
  - Orders: Approve, Pay on AliExpress, Mark paid if needed, Resync, Cancel
  - Jobs
  - Logs
- **Shared:** profit reports across both suppliers, one emergency stop per supplier, plus an "all suppliers" stop.

---

## 10. Security and concealment

- App secret and tokens only ever on the server. Tokens are encrypted in the database. Signing never happens in the browser.
- The static concealment test is extended: no storefront file may import `@/lib/suppliers/aliexpress`, read `Supplier*` tables, or contain "AliExpress" wording.
- Descriptions go through the existing sanitizer, extended for AliExpress (store names, "AliExpress", "Choice", external links, contact details, promo text).
- Image host allow-list (SSRF protection), with the same limits as CJ.
- Every admin action is audit-logged (approve, pay-confirm, cancel, settings, stop).

---

## 11. Environment variables

| Variable | Environments | Secret | Value / note |
|---|---|---|---|
| `ALIEXPRESS_APP_KEY` | Production (+ Preview if testing) | Sensitive | From the approved Open Platform app |
| `ALIEXPRESS_APP_SECRET` | Production (+ Preview) | **Secret** | From the approved app. Never in the database or browser |
| `ALIEXPRESS_API_BASE_URL` | optional | no | Default `https://api-sg.aliexpress.com` |
| `ALIEXPRESS_OAUTH_REDIRECT_URI` | Production | no | `https://gramerbazaar.com/api/admin/suppliers/aliexpress/oauth/callback`. Must exactly match the callback URL registered in the AliExpress app |
| `SUPPLIER_TOKEN_ENCRYPTION_KEY` | Production | **Secret** | New 32-byte base64 key for AliExpress tokens (kept separate from `CJ_TOKEN_ENCRYPTION_KEY`) |
| `ALIEXPRESS_INTEGRATION_ENABLED` | optional | no | `false` turns AliExpress off on the server (kill switch) |
| `ALIEXPRESS_SHIP_TO_COUNTRY` | optional | no | Default `US` |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Production | Sensitive | **Already set** (Production). Add to Preview only if previews must upload |
| `CLOUDINARY_PRODUCT_FOLDER` | optional | no | Default `products` (neutral, no supplier name) |
| `CRON_SECRET` | Production | Secret | **Already set** |
| `CJ_*` | Production | – | Unchanged |

Generate the encryption key with: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`

---

## 12. What you provide at approval

1. App Key and App Secret, entered in Vercel by you, never in chat.
2. Confirm the **callback URL** registered in the app: `https://gramerbazaar.com/api/admin/suppliers/aliexpress/oauth/callback`.
3. The list of API permissions granted to the app (the screenshot of the app's API list is enough). The adapter is built against exactly those methods.
4. An AliExpress **buyer account** with a payment method. This is the account that authorizes the app and pays the orders.
5. Decisions:
   - default import status (Draft recommended for fashion);
   - markup for AliExpress (default 40%, same as CJ);
   - return policy for supplier-shipped fashion items.

## 13. Prerequisites before implementation (already pending)

- Deploy the **marketplace-owned Official Store** change (migration `20261202000000_marketplace_owned_vendor`), which removes the vendor payout requirement and enables PayPal for Official Store products.
- Neon capacity: network transfer is near the free limit. Moving images to Cloudinary (section 6) helps, and an upgrade is recommended before a large fashion catalog.
- Cloudinary plan capacity check. Example estimate: 1,000 products × 6 images × ~150 KB WebP ≈ 0.9 GB stored, plus delivery bandwidth.

## 14. Implementation plan (after approval)

| Phase | Scope | Estimate |
|---|---|---|
| 1 | Supplier core (types, adapter registry), Cloudinary image store (+ CJ switch), `Supplier*` migration, AE signing + OAuth + encrypted tokens, Settings and Test Connection | 2–3 days |
| 2 | AE search, URL import, US-SKU derivation, fashion variant mapping, duplicate index (+ CJ backfill), stock and price sync | 4–5 days |
| 3 | Order fan-out per store, unpaid order creation, Approve / Pay on AliExpress / status sync, tracking → Shipment, emergency stop, cron | 3–4 days |
| 4 | Live verification with your account (search → import → one real order you choose to pay), concealment audit, docs | 2–3 days |

Total: about **2–3 weeks** of development after approval. Each phase is deployed behind `enabled = false` until you switch it on.

## 15. Open items to confirm at approval

- Exact method names and fields granted to the app, especially the search method and the SKU "Ships From" property.
- Whether AliExpress message push (order and logistics events) is available to the app. If not, polling only.
- The per-app rate limit.
- Whether `ds.order.create` accepts a US address with no phone, and which shipping service names apply to US warehouses.
