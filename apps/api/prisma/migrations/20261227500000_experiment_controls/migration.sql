-- AlterEnum
ALTER TYPE "ExperimentState" ADD VALUE 'paused' BEFORE 'completed';
ALTER TYPE "ExperimentState" ADD VALUE 'cancelled';
ALTER TYPE "TrialState" ADD VALUE 'cancelled';
ALTER TYPE "AttemptState" ADD VALUE 'cancelled';

-- AlterTable
ALTER TABLE "Experiment" ADD COLUMN     "concurrentTrials" INTEGER;

-- The experiments that have started get the default of the Settings sheet.
UPDATE "Experiment" SET "concurrentTrials" = 4 WHERE "lockedAt" IS NOT NULL;

-- CreateEnum
CREATE TYPE "RunEventType" AS ENUM ('paused', 'resumed', 'cancelled', 'concurrent_trials_changed');

-- CreateTable
CREATE TABLE "RunEvent" (
    "id" UUID NOT NULL,
    "experimentId" UUID NOT NULL,
    "type" "RunEventType" NOT NULL,
    "detail" TEXT,
    "byId" UUID,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RunEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RunEvent_experimentId_idx" ON "RunEvent"("experimentId");

-- AddForeignKey
ALTER TABLE "RunEvent" ADD CONSTRAINT "RunEvent_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "Experiment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunEvent" ADD CONSTRAINT "RunEvent_byId_fkey" FOREIGN KEY ("byId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;
