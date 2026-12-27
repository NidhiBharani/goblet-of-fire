-- CreateEnum
CREATE TYPE "ModelJob" AS ENUM ('judge', 'ai_reviewer', 'default_model');

-- CreateTable
CREATE TABLE "ModelAssignment" (
    "id" UUID NOT NULL,
    "job" "ModelJob" NOT NULL,
    "modelEntryId" UUID NOT NULL,
    "savedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ModelAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ModelAssignment_job_createdAt_idx" ON "ModelAssignment"("job", "createdAt");

-- AddForeignKey
ALTER TABLE "ModelAssignment" ADD CONSTRAINT "ModelAssignment_modelEntryId_fkey" FOREIGN KEY ("modelEntryId") REFERENCES "ModelEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelAssignment" ADD CONSTRAINT "ModelAssignment_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "ModelAssignment"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
