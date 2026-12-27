ALTER TYPE "TrialResult" ADD VALUE 'not_scored_judge_fault';
ALTER TYPE "ModelCallPurpose" ADD VALUE 'judge';
ALTER TYPE "ModelCallPurpose" ADD VALUE 'calibration';
ALTER TYPE "ModelCallPurpose" ADD VALUE 'rubric_test';
ALTER TYPE "ModelCallPurpose" ADD VALUE 'ai_review';
ALTER TYPE "ModelCallPurpose" ADD VALUE 'pilot';
ALTER TABLE "PlatformModelCall" ALTER COLUMN "projectId" DROP NOT NULL,
  ADD COLUMN "workId" uuid, ADD COLUMN "trialId" uuid REFERENCES "Trial";
CREATE INDEX "PlatformModelCall_workId_idx" ON "PlatformModelCall"("workId");
CREATE TABLE "CalibrationLabel" (
  number integer PRIMARY KEY, labels jsonb NOT NULL, "accountId" uuid NOT NULL REFERENCES "Account",
  "updatedAt" timestamptz(3) NOT NULL
);
CREATE TABLE "JudgeCalibration" (
  id uuid PRIMARY KEY, "modelEntryId" uuid NOT NULL REFERENCES "ModelEntry", "realModel" text,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(), state text NOT NULL,
  labels jsonb NOT NULL, marks json NOT NULL, figures jsonb, error text
);
CREATE INDEX "JudgeCalibration_modelEntryId_createdAt_idx" ON "JudgeCalibration"("modelEntryId","createdAt");
CREATE TABLE "ScoreVersion" (
  id uuid PRIMARY KEY, "experimentId" uuid NOT NULL REFERENCES "Experiment", number integer NOT NULL,
  reason text NOT NULL, official boolean NOT NULL DEFAULT false, state text NOT NULL, changes jsonb NOT NULL,
  excluded jsonb NOT NULL, "judgeModelEntryId" uuid REFERENCES "ModelEntry", "realModel" text,
  limitations text[] NOT NULL DEFAULT '{}', results json, error text,
  UNIQUE ("experimentId", number)
);
CREATE UNIQUE INDEX one_official ON "ScoreVersion" ("experimentId") WHERE official;
INSERT INTO "ScoreVersion" (id,"experimentId",number,reason,official,state,changes,excluded)
SELECT gen_random_uuid(), id,1,'Original scoring',true,'completed','[]','[]' FROM "Experiment" WHERE "lockedAt" IS NOT NULL;
ALTER TABLE "TrialScore" ADD COLUMN "judgeModelEntryId" uuid REFERENCES "ModelEntry",
 ADD COLUMN "realModel" text, ADD COLUMN "scoreVersionId" uuid REFERENCES "ScoreVersion";
UPDATE "TrialScore" s SET "scoreVersionId"=v.id FROM "Trial" t JOIN "Run" r ON t."runId"=r.id
 JOIN "ScoreVersion" v ON v."experimentId"=r."experimentId" WHERE t.id=s."trialId";
