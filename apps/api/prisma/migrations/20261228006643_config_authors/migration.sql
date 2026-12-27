-- AlterTable
ALTER TABLE "ConfigVersion" ADD COLUMN     "savedById" UUID,
ADD COLUMN     "startedFromId" UUID;

-- AddForeignKey
ALTER TABLE "ConfigVersion" ADD CONSTRAINT "ConfigVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfigVersion" ADD CONSTRAINT "ConfigVersion_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES "ConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

