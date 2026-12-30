ALTER TABLE "ModelEntryVersion"
  ADD COLUMN "cachedInputPricePerMillion" DECIMAL(65,30),
  ADD COLUMN "priceUnpricedPins" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ModelCall" ADD COLUMN "cachedInputTokens" INTEGER
  CHECK ("cachedInputTokens" IS NULL OR ("inputTokens" IS NOT NULL AND "cachedInputTokens" BETWEEN 0 AND "inputTokens"));
ALTER TABLE "PlatformModelCall" ADD COLUMN "cachedInputTokens" INTEGER
  CHECK ("cachedInputTokens" IS NULL OR ("inputTokens" IS NOT NULL AND "cachedInputTokens" BETWEEN 0 AND "inputTokens"));
ALTER TABLE "ChatModelCall" ADD COLUMN "cachedInputTokens" INTEGER
  CHECK ("cachedInputTokens" IS NULL OR ("inputTokens" IS NOT NULL AND "cachedInputTokens" BETWEEN 0 AND "inputTokens"));
