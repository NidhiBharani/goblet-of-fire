ALTER TABLE "HarnessBuild"
  ADD COLUMN "number" INTEGER,
  ADD COLUMN "note" TEXT,
  ADD COLUMN "savedById" UUID,
  ADD COLUMN "startedFromId" UUID,
  ADD COLUMN "settings" JSONB,
  ADD CONSTRAINT "HarnessBuild_name_number_key" UNIQUE ("name","number");
ALTER TABLE "TaskVersion" ADD COLUMN "savedById" UUID, ADD COLUMN "startedFromId" UUID;
ALTER TABLE "TaskSetVersion" ADD COLUMN "savedById" UUID, ADD COLUMN "startedFromId" UUID;
ALTER TABLE "TaskDraft" ADD COLUMN "id" UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE;
CREATE TABLE "VersionDraft" (
  "id" UUID PRIMARY KEY,
  "projectId" UUID NOT NULL REFERENCES "Project"("id"),
  "accountId" UUID NOT NULL REFERENCES "Account"("id"),
  "kind" TEXT NOT NULL,
  "itemId" UUID NOT NULL,
  "basedOnVersionId" UUID NOT NULL,
  "content" JSONB NOT NULL,
  UNIQUE ("projectId","accountId","kind","itemId")
);
