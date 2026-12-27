-- CreateTable
CREATE TABLE "ExperimentResults" (
    "experimentId" UUID NOT NULL,
    "awaitingDiagnosis" INTEGER NOT NULL,
    "countedAsFailures" JSONB NOT NULL,
    "leftOut" JSONB NOT NULL,

    CONSTRAINT "ExperimentResults_pkey" PRIMARY KEY ("experimentId")
);

-- AddForeignKey
ALTER TABLE "ExperimentResults" ADD CONSTRAINT "ExperimentResults_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "Experiment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
