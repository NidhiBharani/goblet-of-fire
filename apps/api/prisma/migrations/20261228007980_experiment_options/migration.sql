ALTER TYPE "PauseReason" ADD VALUE 'project_budget';
ALTER TYPE "ModelCallPurpose" ADD VALUE 'model_test';
ALTER TABLE "Project" ADD COLUMN "experimentDefaults" JSONB;
ALTER TABLE "Experiment" ADD COLUMN "followsId" UUID REFERENCES "Experiment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ProjectBudget" (
  "id" UUID PRIMARY KEY,
  "projectId" UUID NOT NULL REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "amountUsd" DECIMAL(65,30),
  "savedBy" UUID NOT NULL REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "savedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ProjectBudget_projectId_savedAt_idx" ON "ProjectBudget"("projectId","savedAt");
CREATE TABLE "BudgetAlert" (
  "projectId" UUID NOT NULL REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "month" TEXT NOT NULL,
  PRIMARY KEY ("projectId","month")
);
CREATE TABLE "SavedSetup" (
  "id" UUID PRIMARY KEY,
  "projectId" UUID NOT NULL REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "ownerId" UUID NOT NULL REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "plan" JSONB NOT NULL
);
CREATE UNIQUE INDEX "SavedSetup_projectId_name_key" ON "SavedSetup"("projectId","name");
CREATE TABLE "CapabilityTest" (
  "id" UUID PRIMARY KEY,
  "projectId" UUID NOT NULL REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "versionId" UUID NOT NULL REFERENCES "ModelEntryVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "testedById" UUID NOT NULL REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "testedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "results" JSONB NOT NULL
);
CREATE INDEX "CapabilityTest_versionId_idx" ON "CapabilityTest"("versionId");
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "ProjectBudget" FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "BudgetAlert" FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "CapabilityTest" FOR EACH ROW EXECUTE FUNCTION refuse_change();
ALTER TABLE "Project" ADD COLUMN "startingMode" TEXT NOT NULL DEFAULT 'ai_and_human';
ALTER TABLE "JudgeCalibration" ADD COLUMN "projectId" UUID REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Legacy calibration calls have no attributable project. Require one on every new call.
ALTER TABLE "PlatformModelCall" ADD CONSTRAINT "call_has_project" CHECK ("projectId" IS NOT NULL) NOT VALID;
