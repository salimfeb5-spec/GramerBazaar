import { NextResponse } from "next/server";
import Stripe from "stripe";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { getStripe } from "@/lib/stripe";
import { syncConnectedVendorAccount } from "@/lib/stripe-connect";
import { getSiteUrl } from "@/lib/site-url";
import { requirePayoutAccess } from "@/lib/payout-access";
import { earningsHiddenResponse } from "@/lib/earnings-visibility";

/**
 * Vendor Stripe Connect onboarding ("Connect with Stripe" / manage / sync).
 *
 * Every step is tracked; a failure is logged as one JSON line `[stripe-connect] FAILED` (Vercel →
 * Logs) with the step, Stripe error type/code/message and request id, and the same non-secret
 * diagnostics are returned to the browser as { error, stage, stripeCode, stripeRequestId }.
 *
 * Status codes: 503 only when the server is not configured (no STRIPE_SECRET_KEY / site URL);
 * 502 when Stripe rejects a call; 500 for database errors.
 */
type Stage =
  | "load-vendor" | "stripe-client" | "site-url" | "retrieve-account" | "create-account"
  | "save-account" | "create-account-link" | "create-login-link";

const returnTargets = ["earnings", "join", "dashboard"] as const;
type ReturnTarget = (typeof returnTargets)[number];
const returnPaths: Record<ReturnTarget, string> = { earnings: "/vendor/earnings", join: "/vendor/join/success", dashboard: "/vendor" };

class StageError extends Error {
  constructor(readonly stage: Stage, readonly status: number, message: string, readonly publicMessage: string) {
    super(message);
  }
}

function keyMode() {
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (!key) return "missing";
  if (key.startsWith("sk_live_")) return "live";
  if (key.startsWith("sk_test_")) return "test";
  if (key.startsWith("rk_live_")) return "restricted-live";
  if (key.startsWith("rk_test_")) return "restricted-test";
  return "unrecognized-prefix";
}

/** Stripe's explanation for common Connect setup errors, shown to the vendor and the admin. */
function connectHint(error: Stripe.errors.StripeError) {
  const message = error.message ?? "";
  if (/signed up for Connect|Connect.*not.*enabled|platform profile|review the responsibilities/i.test(message)) {
    return "Stripe Connect is not fully set up on the GramerBazaar Stripe account (Stripe Dashboard → Connect → finish the platform profile / activate Connect for this mode).";
  }
  if (error.code === "url_invalid" || /url/i.test(error.param ?? "")) {
    return "Stripe rejected the return URL. In live mode NEXTAUTH_URL must be a public https:// URL.";
  }
  if (error.type === "StripeAuthenticationError") return "STRIPE_SECRET_KEY is invalid or revoked.";
  if (error.type === "StripePermissionError") return "STRIPE_SECRET_KEY is a restricted key without Connect (Accounts / Account Links) permission.";
  if (error.code === "country_unsupported" || error.param === "country") return "Stripe does not support this seller country for Express accounts.";
  return null;
}

async function step<T>(stage: Stage, run: () => Promise<T>, context: Record<string, unknown>): Promise<T> {
  try {
    const result = await run();
    console.info(`[stripe-connect] ${stage} ok`, JSON.stringify(context));
    return result;
  } catch (error) {
    if (error instanceof StageError) throw error;
    if (error instanceof Stripe.errors.StripeError) {
      const hint = connectHint(error);
      const details = {
        ...context, stage,
        stripeType: error.type, stripeCode: error.code ?? null, stripeParam: error.param ?? null,
        stripeStatus: error.statusCode ?? null, stripeRequestId: error.requestId ?? null,
        message: error.message, hint
      };
      console.error("[stripe-connect] FAILED", JSON.stringify(details));
      if (!/No such account|does not have access to account/i.test(error.message)) recordFailure(details);
      throw Object.assign(new StageError(stage, 502, error.message, hint ?? `Stripe rejected the request: ${error.message}`), {
        stripeCode: error.code ?? error.type, stripeRequestId: error.requestId ?? null
      });
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error("[stripe-connect] FAILED", JSON.stringify({ ...context, stage, message, stack: error instanceof Error ? error.stack : undefined }));
    recordFailure({ ...context, stage, message });
    throw new StageError(stage, 500, message, "We could not save your Stripe account. Please try again.");
  }
}

/** Keep the latest failure for Admin → Payments health (no secrets: stage, Stripe code, message). */
function recordFailure(details: Record<string, unknown>) {
  const value = JSON.stringify({ at: new Date().toISOString(), ...details }).slice(0, 2000);
  void prisma.siteSetting.upsert({
    where: { key: "stripe_connect_last_error" },
    update: { value },
    create: { key: "stripe_connect_last_error", value }
  }).catch(() => undefined);
}

/** True when a stored account id can no longer be used (deleted, or created in the other Stripe mode). */
function isMissingAccount(error: unknown) {
  return error instanceof StageError && /No such account|does not have access to account|resource_missing|account_invalid/i.test(error.message);
}

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "vendor-stripe-onboarding", limit: 10, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "VENDOR") return NextResponse.json({ error: "Only signed-in sellers can connect payouts." }, { status: 403 });
  // Earnings area hidden by an admin → no payout settings either.
  const hidden = await earningsHiddenResponse(session.user.id, "/api/vendor/stripe-account");
  if (hidden) return hidden;
  // Stripe Connect is part of the payout area: email OTP on this device first.
  const gate = await requirePayoutAccess(session.user.id);
  if (gate) return NextResponse.json(gate.body, { status: gate.status });
  let action = "connect";
  // Where Stripe sends the vendor back: Earnings (default), the /vendor/join success page or the dashboard.
  let returnTo: ReturnTarget = "earnings";
  if (request.headers.get("content-type")?.includes("application/json")) {
    try {
      const body: unknown = await request.json();
      if (typeof body !== "object" || body === null || !("action" in body) || !["connect", "manage", "sync"].includes(String(body.action))) {
        return NextResponse.json({ error: "Choose a valid Stripe payment action." }, { status: 400 });
      }
      action = String(body.action);
      if ("returnTo" in body && body.returnTo !== undefined) {
        const target = returnTargets.find((value) => value === body.returnTo);
        if (!target) return NextResponse.json({ error: "Choose a valid return page." }, { status: 400 });
        returnTo = target;
      }
    } catch {
      return NextResponse.json({ error: "The Stripe payment request was not valid JSON." }, { status: 400 });
    }
  }

  const context: Record<string, unknown> = { action, userId: session.user.id, keyMode: keyMode(), env: process.env.VERCEL_ENV ?? "local" };
  try {
    const vendor = await step("load-vendor", () => prisma.vendor.findUnique({
      where: { userId: session.user.id },
      select: { id: true, countryCode: true, stripeAccountId: true, user: { select: { email: true } } }
    }), context);
    context.vendorFound = Boolean(vendor);
    context.vendorId = vendor?.id ?? null;
    context.storedAccountId = vendor?.stripeAccountId ?? null;
    if (!vendor) return NextResponse.json({ error: "Your seller profile was not found.", stage: "load-vendor" }, { status: 404 });
    // New sellers may add their bank account while their shop is still under review (/vendor/join):
    // nothing is paid out until an approved product sells, and the payout email-code gate above still applies.
    if (!vendor.user.email) return NextResponse.json({ error: "Add an email address to your account before connecting payouts.", stage: "load-vendor" }, { status: 400 });

    if (context.keyMode === "missing") {
      console.error("[stripe-connect] FAILED", JSON.stringify({ ...context, stage: "stripe-client", message: "STRIPE_SECRET_KEY is not set in this deployment." }));
      return NextResponse.json({ error: "Stripe is not configured on the server (STRIPE_SECRET_KEY missing).", stage: "stripe-client" }, { status: 503 });
    }
    const stripe = getStripe();

    if (action === "sync" || action === "manage") {
      if (!vendor.stripeAccountId) return NextResponse.json({ error: "Connect a Stripe account before managing payment details.", stage: "retrieve-account" }, { status: 400 });
      const storedId = vendor.stripeAccountId;
      const account = await step("retrieve-account", () => stripe.accounts.retrieve(storedId), context);
      const updated = await step("save-account", () => syncConnectedVendorAccount(account, vendor.id), context);
      if (!updated) throw new StageError("save-account", 500, "Vendor row disappeared during sync.", "We could not save your Stripe account. Please try again.");
      if (action === "sync") {
        return NextResponse.json({ accountStatus: updated.stripeAccountStatus, payoutsEnabled: updated.stripePayoutsEnabled, detailsSubmitted: updated.stripeDetailsSubmitted });
      }
      if (!account.details_submitted) {
        // Express dashboard login links only work after onboarding; send unfinished accounts back to onboarding.
        action = "connect";
      } else {
        const loginLink = await step("create-login-link", () => stripe.accounts.createLoginLink(account.id), context);
        return NextResponse.json({ url: loginLink.url });
      }
    }

    const baseUrl = getSiteUrl();
    context.siteUrl = baseUrl;
    const liveKey = String(context.keyMode).includes("live");
    if (!baseUrl) {
      console.error("[stripe-connect] FAILED", JSON.stringify({ ...context, stage: "site-url", message: "No NEXTAUTH_URL / AUTH_URL / Vercel URL." }));
      return NextResponse.json({ error: "The site URL is not configured (NEXTAUTH_URL).", stage: "site-url" }, { status: 503 });
    }
    if (liveKey && (!baseUrl.startsWith("https://") || /localhost|127\.0\.0\.1/.test(baseUrl))) {
      console.error("[stripe-connect] FAILED", JSON.stringify({ ...context, stage: "site-url", message: "Live Stripe requires a public https return URL." }));
      return NextResponse.json({ error: `Stripe live mode needs a public https site URL; NEXTAUTH_URL is ${baseUrl}.`, stage: "site-url" }, { status: 503 });
    }
    const returnPath = returnPaths[returnTo];
    const refreshUrl = new URL(`${returnPath}?connect=refresh`, baseUrl).toString();
    const returnUrl = new URL(`${returnPath}?connect=complete`, baseUrl).toString();

    let account: Stripe.Account | null = null;
    if (vendor.stripeAccountId) {
      const storedId = vendor.stripeAccountId;
      try {
        account = await step("retrieve-account", () => stripe.accounts.retrieve(storedId), context);
      } catch (error) {
        if (!isMissingAccount(error)) throw error;
        // Stored id is from the other Stripe mode (test ↔ live) or was deleted: start a new account.
        console.warn("[stripe-connect] stored account unusable, creating a new one", JSON.stringify(context));
        await step("save-account", () => prisma.vendor.update({
          where: { id: vendor.id },
          data: { stripeAccountId: null, stripeAccountStatus: null, stripeChargesEnabled: false, stripePayoutsEnabled: false, stripeDetailsSubmitted: false }
        }), context);
      }
    }
    if (!account) {
      // Idempotency key per vendor per 10 minutes: protects against double clicks without replaying a
      // failed attempt (Stripe caches errors per key for 24h, which kept onboarding broken after a fix).
      const window = Math.floor(Date.now() / 600_000);
      const created = await step("create-account", () => stripe.accounts.create({
        type: "express",
        country: vendor.countryCode || "US",
        email: vendor.user.email ?? undefined,
        capabilities: { transfers: { requested: true } },
        metadata: { vendorId: vendor.id }
      }, { idempotencyKey: `vendor-connect-${vendor.id}-${String(context.keyMode)}-${window}` }), { ...context, country: vendor.countryCode });
      account = created;
      context.createdAccountId = created.id;
    }
    const connected = account;
    const saved = await step("save-account", () => syncConnectedVendorAccount(connected, vendor.id), { ...context, accountId: connected.id });
    if (!saved) throw new StageError("save-account", 500, "Vendor row disappeared while saving the Stripe account.", "We could not save your Stripe account. Please try again.");

    const link = await step("create-account-link", () => stripe.accountLinks.create({
      account: connected.id,
      refresh_url: refreshUrl,
      return_url: returnUrl,
      type: "account_onboarding",
      collection_options: { fields: "eventually_due" }
    }), { ...context, accountId: connected.id, refreshUrl, returnUrl });
    return NextResponse.json({ url: link.url });
  } catch (error) {
    if (error instanceof StageError) {
      const extra = error as StageError & { stripeCode?: string; stripeRequestId?: string | null };
      return NextResponse.json({
        error: error.publicMessage,
        stage: error.stage,
        ...(extra.stripeCode ? { stripeCode: extra.stripeCode } : {}),
        ...(extra.stripeRequestId ? { stripeRequestId: extra.stripeRequestId } : {})
      }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error("[stripe-connect] FAILED", JSON.stringify({ ...context, stage: "unknown", message, stack: error instanceof Error ? error.stack : undefined }));
    return NextResponse.json({ error: `Stripe connection failed: ${message}`, stage: "unknown" }, { status: 500 });
  }
}
