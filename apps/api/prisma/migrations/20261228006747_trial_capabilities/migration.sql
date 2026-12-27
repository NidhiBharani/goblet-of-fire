-- AlterTable
ALTER TABLE "Trial" ADD COLUMN     "adapterEntryId" UUID,
ADD COLUMN     "modelEntryVersionId" UUID,
ADD COLUMN     "pairEntryId" UUID;

-- AddForeignKey
ALTER TABLE "Trial" ADD CONSTRAINT "Trial_modelEntryVersionId_fkey" FOREIGN KEY ("modelEntryVersionId") REFERENCES "ModelEntryVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trial" ADD CONSTRAINT "Trial_adapterEntryId_fkey" FOREIGN KEY ("adapterEntryId") REFERENCES "CapabilityEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trial" ADD CONSTRAINT "Trial_pairEntryId_fkey" FOREIGN KEY ("pairEntryId") REFERENCES "CapabilityEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;



