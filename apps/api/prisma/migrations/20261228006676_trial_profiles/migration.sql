-- AlterTable
ALTER TABLE "Trial" ADD COLUMN     "profileVersionId" UUID;

-- AddForeignKey
ALTER TABLE "Trial" ADD CONSTRAINT "Trial_profileVersionId_fkey" FOREIGN KEY ("profileVersionId") REFERENCES "BehaviourProfileVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

