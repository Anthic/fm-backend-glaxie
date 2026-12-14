ALTER TABLE "free_gift_signups" ADD COLUMN IF NOT EXISTS "confirmedAt" TIMESTAMP(3);
ALTER TABLE "free_gift_signups" ADD COLUMN IF NOT EXISTS "confirmTokenHash" TEXT;
ALTER TABLE "free_gift_signups" ADD COLUMN IF NOT EXISTS "confirmSentAt" TIMESTAMP(3);

-- Everyone who signed up before this change keeps their place: they count as confirmed.
UPDATE "free_gift_signups" SET "confirmedAt" = "createdAt" WHERE "confirmedAt" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "free_gift_signups_confirmTokenHash_key" ON "free_gift_signups"("confirmTokenHash");
CREATE INDEX IF NOT EXISTS "free_gift_signups_confirmedAt_idx" ON "free_gift_signups"("confirmedAt");
