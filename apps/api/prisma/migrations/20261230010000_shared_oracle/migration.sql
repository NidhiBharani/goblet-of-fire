ALTER TABLE "TaskDraft" ADD COLUMN "oracleAdvice" JSONB;
ALTER TABLE "Diagnosis" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'human';
ALTER TABLE "ScoreVersion" ADD COLUMN "oracle" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "OracleAssessment" (
    "id" UUID PRIMARY KEY,
    "scoreVersionId" UUID NOT NULL REFERENCES "ScoreVersion"("id") ON DELETE CASCADE,
    "trialId" UUID NOT NULL REFERENCES "Trial"("id") ON DELETE CASCADE,
    "position" INTEGER NOT NULL CHECK ("position" >= 0),
    "evidence" JSON NOT NULL,
    "rubric" JSON,
    "submittedById" UUID REFERENCES "Account"("id"),
    "submittedAt" TIMESTAMPTZ(3),
    UNIQUE ("scoreVersionId", "trialId", "position")
);
CREATE INDEX "OracleAssessment_scoreVersionId_submittedAt_idx" ON "OracleAssessment" ("scoreVersionId","submittedAt");
ALTER TABLE "TaskValidation" ADD COLUMN "oracle" JSON;
CREATE INDEX "OracleAssessment_trialId_idx" ON "OracleAssessment" ("trialId");
