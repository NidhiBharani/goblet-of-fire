-- AlterTable
ALTER TABLE "Agent" ADD COLUMN     "profileId" UUID;

-- AddForeignKey
ALTER TABLE "Agent" ADD CONSTRAINT "Agent_profileId_projectId_fkey" FOREIGN KEY ("profileId", "projectId") REFERENCES "BehaviourProfile"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE;

