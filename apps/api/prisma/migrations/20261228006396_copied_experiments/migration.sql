-- AlterTable
ALTER TABLE "Experiment" ADD COLUMN     "copiedFromId" UUID;

-- AddForeignKey
ALTER TABLE "Experiment" ADD CONSTRAINT "Experiment_copiedFromId_fkey" FOREIGN KEY ("copiedFromId") REFERENCES "Experiment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
