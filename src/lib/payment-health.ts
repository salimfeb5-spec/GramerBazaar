/**
 * Production payment diagnostics for /admin/payments-health. Never returns secret values, only
 * whether they are present, which mode they are in, and whether the provider accepts them.
 */
import { cronHealth } from "@/lib/cron-health";
import { findSchemaDrift } from "@/lib/schema-drift";
import { isMarketingEmailConfigured } from "@/lib/marketing-resend";
import { isPushConfigured } from "@/lib/push";
import { emailTransport, isEmailDeliveryConfigured } from "@/lib/account-email";
import { getAuthSecret } from "@/lib/auth-secret";
import { autocompleteAddress, isAddressLookupConfigured } from "@/lib/address-lookup";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { checkPayPalCredentials, getPayPalClientId, getPayPalEnvironment, listPayPalWebhooks, PAYPAL_WEBHOOK_EVENTS, PAYPAL_WEBHOOK_PATH } from "@/lib/paypal";
import { enabledPaymentMethods, isStripeConfigured } from "@/lib/checkout-payment-config";
import { getSiteUrl } from "@/lib/site-url";
import { getStripeWebhookSetup, sameWebhookUrl, STRIPE_ACCOUNT_EVENTS, STRIPE_CRITICAL_EVENTS } from "@/lib/stripe-webhook-setup";

export type CheckStatus = "ok" | "warn" | "fail";
export type HealthCheck = { area: string; name: string; status: CheckStatus; detail: string };

const REQUIRED_MIGRATIONS = [
  "20261117000000_product_shipping_units",
  "20261117010000_add_paypal_venmo_payment_methods",
  "20261119000000_sync_product_moderation_and_units",
  "20261119010000_paypal_venmo_checkout",
  "20261119020000_paypal_dispute_lifecycle",
  "20261120000000_payout_management",
  "20261120010000_vendor_shipping_payouts",
  "20261120020000_vendor_paypal_verification",
  "20261120030000_stripe_webhook_received_at",
  "20261121000000_account_security",
  "20261121010000_marketing_analytics",
  "20261121020000_foreign_key_indexes",
  "20261121030000_vendor_hide_earnings",
  "20261122000000_guest_checkout",
  "20261122010000_payout_method_columns",
  "20261123000000_marketing_automation",
  "20261124000000_product_promo_badge",
  "20261125000000_audit_indexes_and_cleanup"
];

export type PayPalWebhookSetup = {
  /** Exact URL to register in PayPal (null when the site URL is unknown). */
  url: string | null;
  events: readonly string[];
  envVar: "PAYPAL_WEBHOOK_ID";
  environment: "live" | "sandbox";
  dashboardUrl: string;
  configured: boolean;
};

/** What to register in PayPal for the webhook, for the setup box on /admin/payments-health. */
export { getStripeWebhookSetup };

export function getPayPalWebhookSetup(): PayPalWebhookSetup {
  const site = getSiteUrl();
  return {
    url: site ? new URL(PAYPAL_WEBHOOK_PATH, site).toString() : null,
    events: PAYPAL_WEBHOOK_EVENTS,
    envVar: "PAYPAL_WEBHOOK_ID",
    environment: getPayPalEnvironment(),
    dashboardUrl: "https://developer.paypal.com/dashboard/applications",
    configured: Boolean(process.env.PAYPAL_WEBHOOK_ID?.trim())
  };
}

function keyMode(value: string | undefined, live: string, test: string) {
  if (!value?.trim()) return "missing";
  if (value.startsWith(live)) return "live";
  if (value.startsWith(test)) return "test";
  return "unrecognized";
}

export async function runPaymentHealthChecks(): Promise<HealthCheck[]> {
  const checks: HealthCheck[] = [];
  const production = process.env.VERCEL_ENV === "production";
  const add = (area: string, name: string, status: CheckStatus, detail: string) => checks.push({ area, name, status, detail });

  // Deployment
  const commit = process.env.VERCEL_GIT_COMMIT_SHA;
  add("Deployment", "Running commit", commit ? "ok" : "warn",
    commit ? `${commit.slice(0, 7)} on ${process.env.VERCEL_GIT_COMMIT_REF ?? "unknown branch"} — "${process.env.VERCEL_GIT_COMMIT_MESSAGE ?? ""}" (${process.env.VERCEL_ENV ?? "unknown env"})` : "Not running on Vercel (no VERCEL_GIT_COMMIT_SHA).");

  // Site URL
  const siteUrl = getSiteUrl();
  const localhost = siteUrl ? /localhost|127\.0\.0\.1/.test(siteUrl) : false;
  add("Site", "Site URL (Stripe return URLs)", !siteUrl ? "fail" : production && localhost ? "fail" : "ok",
    !siteUrl ? "No NEXTAUTH_URL / AUTH_URL / Vercel URL." : `${siteUrl}${process.env.NEXTAUTH_URL ? " (NEXTAUTH_URL)" : " (derived from Vercel)"}${production && localhost ? " — points to localhost in production; fix NEXTAUTH_URL." : ""}`);

  // Checkout methods
  const enabled = enabledPaymentMethods();
  add("Checkout", "Payment methods shown", enabled.includes("STRIPE") && enabled.includes("PAYPAL") ? "ok" : "warn", enabled.join(", ") || "none");

  // Stripe
  const stripeMode = keyMode(process.env.STRIPE_SECRET_KEY, "sk_live_", "sk_test_");
  const restricted = process.env.STRIPE_SECRET_KEY?.startsWith("rk_");
  add("Stripe", "Secret key", stripeMode === "missing" ? "fail" : production && stripeMode === "test" ? "warn" : "ok",
    restricted ? "Restricted key (rk_…) — must allow Checkout Sessions, PaymentIntents, Refunds, Transfers, Accounts." : `STRIPE_SECRET_KEY ${stripeMode}${production && stripeMode === "test" ? " — production is using a TEST key" : ""}`);
  if (isStripeConfigured()) {
    try {
      const balance = await getStripe().balance.retrieve();
      add("Stripe", "API connection", "ok", `Connected (livemode: ${balance.livemode}).`);
    } catch (error) {
      add("Stripe", "API connection", "fail", error instanceof Error ? error.message.slice(0, 200) : "Stripe API call failed.");
    }
  }
  // Account security: email OTP (payout access, secondary emails) and biometric sign-in.
  add("Site", "Security code emails", isEmailDeliveryConfigured() && getAuthSecret() ? "ok" : "fail",
    isEmailDeliveryConfigured() && getAuthSecret() ? `Email (${emailTransport() === "resend" ? "Resend" : "SMTP"}) and AUTH_SECRET set — password reset, order emails and security codes can be sent.` : "No email transport (RESEND_API_KEY + MARKETING_EMAIL_FROM, or SMTP_*) or AUTH_SECRET missing — password reset, order emails and security codes cannot be sent.");

  // Marketing (first-party analytics, cart recovery, campaigns, push). All optional for checkout.
  add("Marketing", "Marketing email", isMarketingEmailConfigured() ? "ok" : "warn",
    process.env.RESEND_API_KEY && process.env.MARKETING_EMAIL_FROM ? "Resend (RESEND_API_KEY + MARKETING_EMAIL_FROM)." : isMarketingEmailConfigured() ? "Using SMTP (no Resend key) — cart reminders and campaigns are sent through SMTP_*." : "No SMTP_* or Resend key — cart reminders and campaigns cannot be sent.");
  add("Marketing", "Push notifications", isPushConfigured() ? "ok" : "warn",
    isPushConfigured() ? "VAPID keys set — browser notifications enabled." : "Optional. Run `npx web-push generate-vapid-keys`, then set NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT in Vercel to turn on browser notifications.");
  // Scheduled jobs (vercel.json crons). Each run / rejected call is recorded by the cron routes.
  add("Cron", "CRON_SECRET", process.env.CRON_SECRET ? "ok" : "fail", process.env.CRON_SECRET
    ? "Set. Vercel sends it as \"Authorization: Bearer …\" on every scheduled call."
    : "Missing — every scheduled job is rejected: payout holds/release, PayPal reconciliation, order emails, cart reminders and campaigns never run. Set it in Vercel (Production) and redeploy.");
  try {
    for (const job of await cronHealth()) add("Cron", job.label, job.status, job.detail);
  } catch (error) {
    add("Cron", "Cron run history", "warn", error instanceof Error ? error.message.slice(0, 200) : "Could not read cron history.");
  }
  try {
    const [lastEvent] = await prisma.$queryRaw<Array<{ createdAt: Date | null; total: bigint }>>`SELECT max("createdAt") AS "createdAt", count(*) AS total FROM "AnalyticsEvent" WHERE "createdAt" > now() - interval '7 days'`;
    add("Marketing", "First-party analytics", lastEvent?.createdAt ? "ok" : "warn",
      lastEvent?.createdAt ? `${Number(lastEvent.total)} events in the last 7 days; last at ${lastEvent.createdAt.toISOString()}.` : "No analytics events yet (they start after this deployment as visitors browse).");
  } catch (error) {
    add("Marketing", "First-party analytics", "fail", error instanceof Error ? error.message.slice(0, 200) : "Analytics tables unavailable.");
  }

  // Address autocomplete (customer / vendor / checkout address forms)
  if (!isAddressLookupConfigured()) {
    add("Site", "Address Autocomplete", "warn", "Google Places API not configured. Optional — address forms work with manual entry, and city/state are filled from the ZIP code. Set GOOGLE_PLACES_API_KEY later to add street suggestions.");
  } else {
    try {
      const suggestions = await autocompleteAddress("19082", ["US"], `health-${Date.now()}`);
      add("Site", "Address Autocomplete", suggestions.length ? "ok" : "warn", suggestions.length ? `Google Places answering (test "19082" → ${suggestions[0].text || suggestions[0].primary}).` : "Google Places returned no suggestions for a test ZIP.");
    } catch (error) {
      // Optional feature: a failing key never blocks checkout (forms fall back to manual entry).
      add("Site", "Address Autocomplete", "warn", `Google Places not answering: ${error instanceof Error ? error.message : "request failed"}. Forms fall back to manual entry + ZIP lookup. Check that Places API (New) is enabled for GOOGLE_PLACES_API_KEY and billing is active.`);
    }
  }

  // Stripe Connect (vendor onboarding)
  if (isStripeConfigured()) {
    try {
      const accounts = await getStripe().accounts.list({ limit: 3 });
      add("Stripe", "Connect API", "ok", `Accounts API reachable (${accounts.data.length ? `${accounts.data.length}+ connected account(s)` : "no connected accounts yet"}).`);
    } catch (error) {
      add("Stripe", "Connect API", "fail", `${error instanceof Error ? error.message.slice(0, 220) : "Accounts API failed."} — enable Connect in the Stripe Dashboard for this mode and allow Accounts access on restricted keys.`);
    }
  }
  try {
    const [lastError, linkedVendors] = await Promise.all([
      prisma.siteSetting.findUnique({ where: { key: "stripe_connect_last_error" }, select: { value: true } }),
      prisma.vendor.count({ where: { stripeAccountId: { not: null } } })
    ]);
    if (lastError) {
      const parsed = JSON.parse(lastError.value) as Record<string, unknown>;
      add("Stripe", "Last Connect onboarding failure", "warn",
        `${String(parsed.at ?? "")} · step ${String(parsed.stage ?? "?")} · ${parsed.stripeCode ? `code ${String(parsed.stripeCode)} · ` : ""}${String(parsed.message ?? "").slice(0, 220)}${parsed.hint ? ` — ${String(parsed.hint)}` : ""}${parsed.stripeRequestId ? ` (Stripe request ${String(parsed.stripeRequestId)})` : ""}`);
    }
    add("Stripe", "Vendors with Stripe Connect", linkedVendors ? "ok" : "warn", `${linkedVendors} vendor(s) have a connected Stripe account (Vendor.stripeAccountId).`);
  } catch (error) {
    add("Stripe", "Connect status", "fail", error instanceof Error ? error.message.slice(0, 200) : "Could not read Connect status.");
  }
  const whsec = process.env.STRIPE_WEBHOOK_SECRET;
  add("Stripe", "Webhook secret", whsec?.startsWith("whsec_") ? "ok" : "fail",
    whsec ? (whsec.startsWith("whsec_") ? "STRIPE_WEBHOOK_SECRET present." : "STRIPE_WEBHOOK_SECRET does not start with whsec_.") : "STRIPE_WEBHOOK_SECRET missing — card orders stay PENDING forever.");

  // Stripe webhook destinations: must point to THIS app's /api/stripe/webhook.
  const stripeSetup = getStripeWebhookSetup();
  add("Stripe", "Webhook URL to register", stripeSetup.url ? "ok" : "fail", stripeSetup.url ?? "Site URL unknown — set NEXTAUTH_URL.");
  if (isStripeConfigured()) {
    try {
      const endpoints = (await getStripe().webhookEndpoints.list({ limit: 100 })).data;
      const ours = stripeSetup.url ? endpoints.filter((endpoint) => sameWebhookUrl(endpoint.url, stripeSetup.url ?? "")) : [];
      const others = endpoints.filter((endpoint) => !ours.includes(endpoint));
      const otherText = others.length
        ? ` Other destinations (do not reach this app): ${others.map((endpoint) => `${endpoint.url} [${endpoint.status}, ${endpoint.enabled_events.length} event(s)]${/amk_stripe_webhook/.test(endpoint.url) ? " — WordPress classifieds endpoint" : ""}`).join("; ")}.`
        : "";
      if (!ours.length) {
        add("Stripe", "Webhook destination", "fail",
          `No Stripe destination sends to ${stripeSetup.url ?? stripeSetup.secretVar}. Card orders are never marked paid.${otherText}`);
      } else {
        const enabled = new Set(ours.filter((endpoint) => endpoint.status === "enabled").flatMap((endpoint) => endpoint.enabled_events));
        const all = enabled.has("*");
        const missing = all ? [] : STRIPE_ACCOUNT_EVENTS.filter((name) => !enabled.has(name));
        const criticalMissing = missing.filter((name) => (STRIPE_CRITICAL_EVENTS as readonly string[]).includes(name));
        add("Stripe", "Webhook destination", criticalMissing.length ? "fail" : missing.length ? "warn" : "ok",
          `${ours.map((endpoint) => `${endpoint.id} (${endpoint.status})`).join(", ")} → ${stripeSetup.url}.${missing.length ? ` Missing events: ${missing.join(", ")}.` : " All required events subscribed."}${otherText}`);
      }
    } catch (error) {
      add("Stripe", "Webhook destination", "warn", error instanceof Error ? `Could not list webhook destinations: ${error.message.slice(0, 200)}` : "Could not list webhook destinations.");
    }
  }
  try {
    const [lastReceived, lastProcessed, failed, rejection] = await Promise.all([
      prisma.stripeWebhookEvent.findFirst({ orderBy: { receivedAt: "desc" }, select: { type: true, receivedAt: true, status: true } }),
      prisma.stripeWebhookEvent.findFirst({ where: { status: "PROCESSED" }, orderBy: { processedAt: "desc" }, select: { type: true, processedAt: true } }),
      prisma.stripeWebhookEvent.findMany({ where: { status: "FAILED" }, orderBy: { receivedAt: "desc" }, take: 3, select: { type: true, lastError: true } }),
      prisma.siteSetting.findUnique({ where: { key: "stripe_webhook_last_rejection" }, select: { value: true } })
    ]);
    add("Stripe", "Last webhook received", lastReceived ? "ok" : "warn",
      lastReceived ? `${lastReceived.type} at ${lastReceived.receivedAt.toISOString()} (${lastReceived.status === "IGNORED" ? "received; ignored — not a marketplace order, e.g. a test event" : lastReceived.status}).` : "No Stripe event has ever reached /api/stripe/webhook.");
    add("Stripe", "Webhook deliveries", failed.length ? "fail" : lastProcessed ? "ok" : "warn",
      `${lastProcessed ? `Last processed ${lastProcessed.type} at ${lastProcessed.processedAt?.toISOString() ?? "?"}.` : "No processed Stripe webhook yet."}${failed.length ? ` Failing: ${failed.map((event) => `${event.type}: ${(event.lastError ?? "").slice(0, 120)}`).join(" | ")}` : ""}`);
    if (rejection) {
      const parsed = JSON.parse(rejection.value) as { at?: string; reason?: string };
      add("Stripe", "Last rejected delivery", "warn", `${parsed.at ?? ""} · ${parsed.reason ?? ""}`);
    }
  } catch (error) {
    add("Stripe", "Webhook deliveries", "fail", error instanceof Error ? error.message.slice(0, 200) : "Could not read webhook log.");
  }

  // PayPal
  const clientId = getPayPalClientId();
  add("PayPal", "Client id", clientId ? "ok" : "fail",
    clientId ? `Present (${process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID ? "NEXT_PUBLIC_PAYPAL_CLIENT_ID" : "PAYPAL_CLIENT_ID"}).` : "NEXT_PUBLIC_PAYPAL_CLIENT_ID missing.");
  add("PayPal", "Client secret", process.env.PAYPAL_CLIENT_SECRET ? "ok" : "fail", process.env.PAYPAL_CLIENT_SECRET ? "PAYPAL_CLIENT_SECRET present." : "PAYPAL_CLIENT_SECRET missing.");
  const environment = getPayPalEnvironment();
  add("PayPal", "Environment", production && environment === "sandbox" ? "warn" : "ok",
    `${environment}${process.env.PAYPAL_ENV ? " (PAYPAL_ENV)" : " (automatic)"}${production && environment === "sandbox" ? " — production is pointed at the PayPal sandbox" : ""}`);
  if (clientId && process.env.PAYPAL_CLIENT_SECRET) {
    const result = await checkPayPalCredentials();
    add("PayPal", "Credentials accepted", result.ok ? "ok" : "fail",
      result.ok ? `PayPal ${environment} accepted the client id + secret.` : `${result.error} — live credentials need PAYPAL_ENV=live (or unset on production); sandbox credentials need PAYPAL_ENV=sandbox.`);
  }
  // PayPal webhook: PAYPAL_WEBHOOK_ID must be the id of the webhook registered for this exact URL,
  // in the same PayPal app (client id) and mode (live / sandbox). PayPal has no webhook secret.
  const setup = getPayPalWebhookSetup();
  const webhookId = process.env.PAYPAL_WEBHOOK_ID?.trim() ?? "";
  add("PayPal", "Webhook URL to register", setup.url ? "ok" : "fail", setup.url ?? "Site URL unknown — set NEXTAUTH_URL.");
  add("PayPal", "Webhook id (PAYPAL_WEBHOOK_ID)", webhookId ? "ok" : "warn",
    webhookId ? `PAYPAL_WEBHOOK_ID present (${webhookId.slice(0, 4)}…${webhookId.slice(-4)}).` : "PAYPAL_WEBHOOK_ID missing — the webhook endpoint answers 503, so closed-window recovery, disputes, PayPal-side refunds and vendor PayPal payout confirmations are not received in real time (the daily cron still reconciles).");
  if (clientId && process.env.PAYPAL_CLIENT_SECRET) {
    try {
      const webhooks = await listPayPalWebhooks();
      const normalize = (value: string) => value.replace(/\/+$/, "").toLowerCase();
      const forUrl = setup.url ? webhooks.find((hook) => normalize(hook.url) === normalize(setup.url ?? "")) : undefined;
      const byId = webhookId ? webhooks.find((hook) => hook.id === webhookId) : undefined;
      if (!webhooks.length) {
        add("PayPal", "Webhook registered in PayPal", "warn", `No webhooks on this PayPal ${setup.environment} app. Add one for ${setup.url ?? PAYPAL_WEBHOOK_PATH}.`);
      } else if (!forUrl) {
        add("PayPal", "Webhook registered in PayPal", "warn",
          `No webhook for ${setup.url ?? PAYPAL_WEBHOOK_PATH}. Registered: ${webhooks.map((hook) => `${hook.url} (${hook.id})`).join(", ")}. PayPal does not follow redirects, so the URL must match exactly (www vs non-www, https).`);
      } else {
        const subscribed = new Set(forUrl.event_types.map((type) => type.name));
        const missing = subscribed.has("*") ? [] : PAYPAL_WEBHOOK_EVENTS.filter((name) => !subscribed.has(name));
        add("PayPal", "Webhook registered in PayPal", missing.length ? "warn" : "ok",
          `${forUrl.url} → id ${forUrl.id}.${missing.length ? ` Missing events: ${missing.join(", ")}.` : " All required events subscribed."}`);
        if (webhookId && webhookId !== forUrl.id) {
          add("PayPal", "Webhook id matches", "fail",
            `PAYPAL_WEBHOOK_ID does not match the webhook registered for this URL (${forUrl.id})${byId ? `; it belongs to ${byId.url}` : "; it is not on this PayPal app/mode"}. Signature verification will fail — set ${setup.envVar}=${forUrl.id} in Vercel and redeploy.`);
        } else if (!webhookId) {
          add("PayPal", "Webhook id matches", "warn", `Set ${setup.envVar}=${forUrl.id} in Vercel (Production) and redeploy.`);
        } else {
          add("PayPal", "Webhook id matches", "ok", "PAYPAL_WEBHOOK_ID is the webhook registered for this URL.");
        }
      }
    } catch (error) {
      add("PayPal", "Webhook registered in PayPal", "warn", error instanceof Error ? `Could not list PayPal webhooks: ${error.message.slice(0, 200)}` : "Could not list PayPal webhooks.");
    }
  }
  try {
    const [lastProcessed, failed] = await Promise.all([
      prisma.payPalWebhookEvent.findFirst({ where: { status: "PROCESSED" }, orderBy: { processedAt: "desc" }, select: { eventType: true, processedAt: true } }),
      prisma.payPalWebhookEvent.findMany({ where: { status: "FAILED" }, orderBy: { createdAt: "desc" }, take: 3, select: { eventType: true, lastError: true } })
    ]);
    add("PayPal", "Webhook deliveries", failed.length ? "fail" : lastProcessed ? "ok" : "warn",
      `${lastProcessed ? `Last processed ${lastProcessed.eventType} at ${lastProcessed.processedAt?.toISOString() ?? "?"}.` : "No processed PayPal webhook yet."}${failed.length ? ` Failing: ${failed.map((event) => `${event.eventType}: ${(event.lastError ?? "").slice(0, 120)}`).join(" | ")}` : ""}`);
  } catch (error) {
    add("PayPal", "Webhook deliveries", "fail", error instanceof Error ? error.message.slice(0, 200) : "Could not read PayPal webhook log.");
  }

  // Database schema
  try {
    const applied = await prisma.$queryRaw<Array<{ migration_name: string }>>(Prisma.sql`
      SELECT "migration_name" FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL AND "migration_name" IN (${Prisma.join(REQUIRED_MIGRATIONS)})`);
    const missing = REQUIRED_MIGRATIONS.filter((name) => !applied.some((row) => row.migration_name === name));
    add("Database", "Payment migrations", missing.length ? "fail" : "ok",
      missing.length ? `Not applied: ${missing.join(", ")}. Run "npx prisma migrate deploy" against the production DATABASE_URL — orders cannot be created until then.` : "All payment migrations applied.");
  } catch (error) {
    add("Database", "Payment migrations", "fail", error instanceof Error ? error.message.slice(0, 200) : "Could not read _prisma_migrations.");
  }

  // Schema drift: every column in schema.prisma must exist in the database (a field added without a
  // migration breaks every query on that model with P2022).
  try {
    const drift = await findSchemaDrift();
    add("Database", "Schema matches database", drift.length ? "fail" : "ok", drift.length
      ? `Missing columns: ${drift.slice(0, 12).join(", ")}${drift.length > 12 ? ` (+${drift.length - 12} more)` : ""}. Apply the pending migrations (redeploy runs them).`
      : "Every column in schema.prisma exists in the database.");
  } catch (error) {
    add("Database", "Schema matches database", "warn", error instanceof Error ? error.message.slice(0, 200) : "Could not compare the schema.");
  }

  // Recent orders
  try {
    const since = new Date(Date.now() - 7 * 86400000);
    const rows = await prisma.order.groupBy({ by: ["paymentMethod", "paymentStatus"], where: { createdAt: { gte: since } }, _count: { _all: true } });
    add("Orders", "Last 7 days", "ok", rows.length ? rows.map((row) => `${row.paymentMethod} ${row.paymentStatus}: ${row._count._all}`).join(" · ") : "No orders in the last 7 days.");
  } catch (error) {
    add("Orders", "Last 7 days", "fail", error instanceof Error ? error.message.slice(0, 200) : "Could not read orders.");
  }
  return checks;
}
