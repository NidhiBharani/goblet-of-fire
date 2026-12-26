-- CreateEnum
CREATE TYPE "Measure" AS ENUM ('memory', 'skill', 'control');

-- CreateTable
CREATE TABLE "Agent" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Agent_pkey" PRIMARY KEY ("id")
);

-- Only setup has made tasks so far, so each project's go under the agent that setup makes now, with
-- the tags of the seeded task.
INSERT INTO "Agent" ("id", "projectId", "name", "createdById")
SELECT uuidv7(), "id", 'File analyst', "createdById" FROM "Project"
WHERE EXISTS (SELECT FROM "Task" WHERE "projectId" = "Project"."id");

-- AlterTable
ALTER TABLE "Task" ADD COLUMN "agentId" UUID,
ADD COLUMN "focus" TEXT,
ADD COLUMN "measures" "Measure";

UPDATE "Task" SET "agentId" = "Agent"."id", "focus" = 'File analysis', "measures" = 'control'
FROM "Agent" WHERE "Agent"."projectId" = "Task"."projectId";

ALTER TABLE "Task" ALTER COLUMN "agentId" SET NOT NULL,
ALTER COLUMN "focus" SET NOT NULL,
ALTER COLUMN "measures" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Agent_projectId_name_key" ON "Agent"("projectId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Agent_id_projectId_key" ON "Agent"("id", "projectId");

-- CreateIndex
CREATE INDEX "Task_agentId_idx" ON "Task"("agentId");

-- AddForeignKey
ALTER TABLE "Agent" ADD CONSTRAINT "Agent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Agent" ADD CONSTRAINT "Agent_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_agentId_projectId_fkey" FOREIGN KEY ("agentId", "projectId") REFERENCES "Agent"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE;
