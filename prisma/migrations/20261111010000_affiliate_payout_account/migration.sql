CREATE TABLE "AffiliatePayoutAccount" (
  "userId" TEXT NOT NULL,
  "stripeAccountId" TEXT NOT NULL,
  "detailsSubmitted" BOOLEAN NOT NULL DEFAULT false,
  "payoutsEnabled" BOOLEAN NOT NULL DEFAULT false,
  "transfersEnabled" BOOLEAN NOT NULL DEFAULT false,
  "syncedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AffiliatePayoutAccount_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "AffiliatePayoutAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AffiliatePayoutAccount_stripeAccountId_key" ON "AffiliatePayoutAccount"("stripeAccountId");
