-- Payments health: show when the last Stripe webhook arrived (not only when it finished processing).
ALTER TABLE "StripeWebhookEvent" ADD COLUMN IF NOT EXISTS "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
