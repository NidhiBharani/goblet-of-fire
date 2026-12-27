-- AlterEnum
ALTER TYPE "ModelCallPurpose" ADD VALUE 'web_draft';

-- CreateTable
CREATE TABLE "PlatformModelCall" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "modelEntryId" UUID NOT NULL,
    "purpose" "ModelCallPurpose" NOT NULL,
    "modelAskedFor" TEXT NOT NULL,
    "realModel" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "costUsd" DECIMAL(65,30),
    "durationMs" INTEGER NOT NULL,
    "rateLimitWaitMs" INTEGER NOT NULL,
    "retries" INTEGER NOT NULL,
    "ending" "ModelCallEnding" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformModelCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlatformModelCall_projectId_purpose_idx" ON "PlatformModelCall"("projectId", "purpose");

-- AddForeignKey
ALTER TABLE "PlatformModelCall" ADD CONSTRAINT "PlatformModelCall_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformModelCall" ADD CONSTRAINT "PlatformModelCall_modelEntryId_fkey" FOREIGN KEY ("modelEntryId") REFERENCES "ModelEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "PlatformModelCall"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
