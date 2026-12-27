-- AlterTable
ALTER TABLE "Experiment" ADD COLUMN     "concurrentTrials" INTEGER NOT NULL DEFAULT 4,
ADD COLUMN     "lastTurnAt" TIMESTAMPTZ(3);

-- CreateEnum
CREATE TYPE "RunEventType" AS ENUM ('started', 'rate_limited', 'retried', 'not_scored', 'completed');

-- CreateTable
CREATE TABLE "RunEvent" (
    "id" UUID NOT NULL,
    "experimentId" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "type" "RunEventType" NOT NULL,
    "trialId" UUID,
    "reason" TEXT,
    "model" TEXT,
    "waitedMs" INTEGER,

    CONSTRAINT "RunEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RunEvent_experimentId_at_idx" ON "RunEvent"("experimentId", "at");

-- AddForeignKey
ALTER TABLE "RunEvent" ADD CONSTRAINT "RunEvent_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "Experiment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunEvent" ADD CONSTRAINT "RunEvent_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES "Trial"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
