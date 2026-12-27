ALTER TABLE "ScoreVersion" ADD COLUMN "scoredAt" timestamptz(3);
ALTER TYPE "ModelCallPurpose" ADD VALUE 'failure_suggestion';
CREATE TABLE "CrossCheck" (
 id uuid PRIMARY KEY, "trialId" uuid NOT NULL REFERENCES "Trial",
 hypothesis text NOT NULL, "startedById" uuid NOT NULL REFERENCES "Account",
 at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE TABLE "CrossCheckEstimate" (
 "trialId" uuid NOT NULL REFERENCES "Trial", "byId" uuid NOT NULL REFERENCES "Account",
 selection text NOT NULL, PRIMARY KEY ("trialId","byId")
);
ALTER TABLE "Trial" ADD COLUMN "crossCheckId" uuid REFERENCES "CrossCheck",
 ADD COLUMN "leftOut" jsonb NOT NULL DEFAULT '[]',
 ADD CHECK ("crossCheckId" IS NULL OR "runId" IS NULL);
CREATE TABLE "FailureLabel" (
 id uuid PRIMARY KEY, "trialId" uuid NOT NULL REFERENCES "Trial",
 category text NOT NULL CHECK (category IN ('harness_crash','loop','limit_reached','invalid_tool_arguments','stopped_early','graders_disagree','wrong_tool','unknown')),
 source text NOT NULL CHECK (source IN ('rule','suggestion','person')),
 evidence json NOT NULL, note text, "byId" uuid REFERENCES "Account", at timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "FailureLabel_trialId_at_idx" ON "FailureLabel" ("trialId",at);
CREATE UNIQUE INDEX one_rule ON "FailureLabel" ("trialId") WHERE source='rule';
CREATE TABLE "Diagnosis" (
 id uuid PRIMARY KEY, "trialId" uuid NOT NULL REFERENCES "Trial", number integer NOT NULL,
 cause text NOT NULL CHECK (cause IN ('model','harness','config','task','platform')),
 note text NOT NULL, "byId" uuid NOT NULL REFERENCES "Account", at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 "crossCheckId" uuid REFERENCES "CrossCheck", "taskVersionId" uuid NOT NULL REFERENCES "TaskVersion",
 "afterCompletion" boolean NOT NULL, UNIQUE ("trialId",number)
);
CREATE TABLE "RevisedResults" (
 id uuid PRIMARY KEY, "experimentId" uuid NOT NULL REFERENCES "Experiment", "scoreNumber" integer NOT NULL,
 "diagnosisId" uuid NOT NULL REFERENCES "Diagnosis", at timestamptz(3) NOT NULL DEFAULT now(),
 results json NOT NULL, UNIQUE ("experimentId","scoreNumber","diagnosisId")
);
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "FailureLabel" FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "Diagnosis" FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "RevisedResults" FOR EACH ROW EXECUTE FUNCTION refuse_change();
