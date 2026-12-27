-- AlterEnum
ALTER TYPE "ExperimentState" ADD VALUE 'running';
ALTER TYPE "ExperimentState" ADD VALUE 'completed';

-- AlterTable
ALTER TABLE "Experiment" ADD COLUMN     "lockedAt" TIMESTAMPTZ(3),
ADD COLUMN     "plannedComparisons" INTEGER,
ADD COLUMN     "seed" INTEGER;

-- CreateTable
CREATE TABLE "Run" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "experimentId" UUID NOT NULL,
    "configVersionId" UUID NOT NULL,

    CONSTRAINT "Run_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Trial" ADD COLUMN     "place" INTEGER,
ADD COLUMN     "runId" UUID;

-- Nobody knows when the attempts so far started, so only new ones get the time.
ALTER TABLE "Attempt" ADD COLUMN     "startedAt" TIMESTAMPTZ(3);
ALTER TABLE "Attempt" ALTER COLUMN "startedAt" SET DEFAULT CURRENT_TIMESTAMP;

-- DropIndex
DROP INDEX "Trial_configVersionId_taskVersionId_index_key";

-- Each run counts its own trials, and so do all the trials outside any run, which have no "runId".
CREATE UNIQUE INDEX "Trial_runId_configVersionId_taskVersionId_index_key" ON "Trial"("runId", "configVersionId", "taskVersionId", "index") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "Trial_state_idx" ON "Trial"("state");

-- CreateIndex
CREATE UNIQUE INDEX "Run_projectId_number_key" ON "Run"("projectId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Run_experimentId_configVersionId_key" ON "Run"("experimentId", "configVersionId");

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "Experiment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES "ConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trial" ADD CONSTRAINT "Trial_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
