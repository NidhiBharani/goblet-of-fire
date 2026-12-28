-- CreateEnum
CREATE TYPE "ModelState" AS ENUM ('discovered', 'draft', 'approved', 'disabled', 'retired');

-- AlterTable
ALTER TABLE "ModelEntry" ADD COLUMN     "currentVersionId" UUID,
ADD COLUMN     "lastSeenAt" TIMESTAMPTZ(3),
ADD COLUMN     "state" "ModelState" NOT NULL DEFAULT 'discovered',
ADD COLUMN     "warning" TEXT;

-- CreateTable
CREATE TABLE "ModelEntryVersion" (
    "id" UUID NOT NULL,
    "modelEntryId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "family" TEXT,
    "realModel" TEXT,
    "contextWindow" INTEGER,
    "maxOutputTokens" INTEGER,
    "inputPricePerMillion" DECIMAL(65,30),
    "outputPricePerMillion" DECIMAL(65,30),
    "priceDate" DATE,
    "capabilities" JSONB NOT NULL,
    "origin" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "savedById" UUID,
    "startedFromId" UUID,
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ModelEntryVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ModelEntryVersion_modelEntryId_number_key" ON "ModelEntryVersion"("modelEntryId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "ModelEntry_name_key" ON "ModelEntry"("name");

-- CreateIndex
CREATE UNIQUE INDEX "ModelEntry_currentVersionId_key" ON "ModelEntry"("currentVersionId");

-- AddForeignKey
ALTER TABLE "ModelEntry" ADD CONSTRAINT "ModelEntry_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES "ModelEntryVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelEntryVersion" ADD CONSTRAINT "ModelEntryVersion_modelEntryId_fkey" FOREIGN KEY ("modelEntryId") REFERENCES "ModelEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelEntryVersion" ADD CONSTRAINT "ModelEntryVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DROP TRIGGER insert_only ON "ModelEntry";
-- Setup matches these to the shipped capability map, also on an upgrade.
UPDATE "ModelEntry" SET state = 'approved';
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "ModelEntryVersion"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
