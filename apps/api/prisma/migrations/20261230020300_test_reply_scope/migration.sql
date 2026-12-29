ALTER TABLE "TestReply" ADD COLUMN "step" INTEGER CHECK ("step" > 0),
  DROP CONSTRAINT "TestReply_trialId_key";

CREATE UNIQUE INDEX "TestReply_trialId_step_key" ON "TestReply" ("trialId", "step");
-- Ordinary unique indexes allow repeated null steps. Limit each pilot to one task reply too.
CREATE UNIQUE INDEX "TestReply_task_pilot_key" ON "TestReply" ("trialId") WHERE "step" IS NULL;
