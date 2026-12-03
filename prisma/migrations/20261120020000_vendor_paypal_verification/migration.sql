-- PayPal / Venmo / Pay Later checkout is offered only when every vendor in the cart has a verified PayPal account.
ALTER TABLE "Vendor" ADD COLUMN IF NOT EXISTS "paypalVerifiedAt" TIMESTAMP(3);
