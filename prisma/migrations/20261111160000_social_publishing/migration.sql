-- CreateTable
CREATE TABLE "SocialPostEvent" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "actorId" TEXT,
    "type" TEXT NOT NULL,
    "fromStatus" "SocialPostStatus",
    "toStatus" "SocialPostStatus",
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialPostEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SocialPostEvent_postId_createdAt_idx" ON "SocialPostEvent"("postId", "createdAt");

-- AddForeignKey
ALTER TABLE "SocialPostEvent" ADD CONSTRAINT "SocialPostEvent_postId_fkey" FOREIGN KEY ("postId") REFERENCES "SocialPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPostEvent" ADD CONSTRAINT "SocialPostEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
