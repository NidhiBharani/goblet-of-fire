-- AlterEnum
ALTER TYPE "ExperimentState" ADD VALUE 'paused' BEFORE 'completed';
ALTER TYPE "ExperimentState" ADD VALUE 'cancelled';
ALTER TYPE "TrialState" ADD VALUE 'cancelled';
ALTER TYPE "AttemptState" ADD VALUE 'cancelled';

-- CreateEnum
CREATE TYPE "PauseReason" AS ENUM ('by_hand', 'spending_cap', 'proxy_link');

-- CreateEnum
CREATE TYPE "RunEventType" AS ENUM ('started', 'rate_limited', 'retried', 'not_scored', 'paused', 'resumed', 'concurrent_trials_changed', 'spending_cap_changed', 'completed', 'cancelled');

-- AlterTable
ALTER TABLE "Experiment" ADD COLUMN     "concurrentTrials" INTEGER,
ADD COLUMN     "estimate" JSONB,
ADD COLUMN     "lastTurnAt" TIMESTAMPTZ(3),
ADD COLUMN     "pauseReason" "PauseReason",
ADD COLUMN     "spendingCap" JSONB;

-- The experiments that have started get the default of the Settings sheet.
UPDATE "Experiment" SET "concurrentTrials" = 4 WHERE "lockedAt" IS NOT NULL;

-- AlterTable
ALTER TABLE "Attempt" ADD COLUMN     "endedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "RunEvent" (
    "id" UUID NOT NULL,
    "experimentId" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "type" "RunEventType" NOT NULL,
    "byId" UUID,
    "trialId" UUID,
    "reason" TEXT,
    "model" TEXT,
    "lastedMs" INTEGER,
    "pauseReason" "PauseReason",
    "change" JSONB,

    CONSTRAINT "RunEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RunEvent_experimentId_at_idx" ON "RunEvent"("experimentId", "at");

-- AddForeignKey
ALTER TABLE "RunEvent" ADD CONSTRAINT "RunEvent_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "Experiment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunEvent" ADD CONSTRAINT "RunEvent_byId_fkey" FOREIGN KEY ("byId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunEvent" ADD CONSTRAINT "RunEvent_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES "Trial"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
