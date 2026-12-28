-- AlterTable
ALTER TABLE "TaskVersion" ADD COLUMN     "overallPassMark" DOUBLE PRECISION NOT NULL DEFAULT 100,
ADD COLUMN     "stepData" JSONB NOT NULL,
ADD COLUMN     "taskWeight" DOUBLE PRECISION NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Attempt" ADD COLUMN     "stepGrades" JSON;

-- CreateTable
CREATE TABLE "TaskStep" (
    "taskVersionId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "prompt" TEXT NOT NULL,
    "session" INTEGER NOT NULL,
    "resetWorkspace" BOOLEAN NOT NULL,
    "files" JSONB NOT NULL,
    "limits" JSONB NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL,
    "required" BOOLEAN NOT NULL,
    "stopOnFailure" BOOLEAN NOT NULL,
    "reasoning" TEXT NOT NULL,
    "answer" JSONB NOT NULL,
    "criteria" JSONB NOT NULL,
    "passMark" DOUBLE PRECISION NOT NULL,
    "scoring" JSONB NOT NULL,
    "checks" JSONB NOT NULL,

    CONSTRAINT "TaskStep_pkey" PRIMARY KEY ("taskVersionId","position")
);

-- AddForeignKey
ALTER TABLE "TaskStep" ADD CONSTRAINT "TaskStep_taskVersionId_fkey" FOREIGN KEY ("taskVersionId") REFERENCES "TaskVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

