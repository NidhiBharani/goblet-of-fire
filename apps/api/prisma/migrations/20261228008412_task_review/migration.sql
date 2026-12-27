ALTER TABLE "Project" ADD "startingMode" TEXT NOT NULL DEFAULT 'ai_and_human',
  ADD "incompleteReview" TEXT NOT NULL DEFAULT 'block';
ALTER TABLE "TaskVersionState" ADD "review" JSONB, ADD "consistency" JSONB;
ALTER TABLE "Experiment" ADD "taskReviews" JSONB;
ALTER TABLE "Trial" ADD "pilot" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "pilot_no_run" CHECK (NOT "pilot" OR "runId" IS NULL);

CREATE TABLE "TaskReview" (
  id UUID PRIMARY KEY,
  "projectId" UUID NOT NULL REFERENCES "Project",
  "taskId" UUID NOT NULL REFERENCES "Task",
  "versionId" UUID NOT NULL REFERENCES "TaskVersion",
  "previousId" UUID REFERENCES "TaskVersion",
  "authorId" UUID NOT NULL REFERENCES "Account",
  "reviewerId" UUID REFERENCES "Account",
  mode TEXT NOT NULL, state TEXT NOT NULL, outcome TEXT,
  record JSON NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "TaskReview_projectId_state_idx" ON "TaskReview" ("projectId", state);
CREATE INDEX "TaskReview_versionId_idx" ON "TaskReview" ("versionId");

CREATE TABLE "TestReply" (
  id UUID PRIMARY KEY, "taskId" UUID NOT NULL REFERENCES "Task",
  "trialId" UUID UNIQUE REFERENCES "Trial", reply TEXT NOT NULL, good BOOLEAN NOT NULL
);
CREATE INDEX "TestReply_taskId_idx" ON "TestReply" ("taskId");
CREATE TABLE "RubricTest" (
  id UUID PRIMARY KEY, "versionId" UUID NOT NULL REFERENCES "TaskVersion",
  "modelEntryId" UUID NOT NULL REFERENCES "ModelEntry", "replyIds" UUID[] NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting', results JSON NOT NULL DEFAULT '[]',
  consistency JSONB, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "RubricTest_versionId_idx" ON "RubricTest" ("versionId");
