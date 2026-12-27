-- CreateTable
CREATE TABLE "BehaviourProfile" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BehaviourProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BehaviourProfileVersion" (
    "id" UUID NOT NULL,
    "profileId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "savedById" UUID,
    "startedFromId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "contentHash" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "seedMemoryVersionId" UUID,
    "skillVersionIds" UUID[],

    CONSTRAINT "BehaviourProfileVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BehaviourProfile_projectId_idx" ON "BehaviourProfile"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "BehaviourProfile_id_projectId_key" ON "BehaviourProfile"("id", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "BehaviourProfileVersion_profileId_number_key" ON "BehaviourProfileVersion"("profileId", "number");

-- AddForeignKey
ALTER TABLE "BehaviourProfile" ADD CONSTRAINT "BehaviourProfile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BehaviourProfileVersion" ADD CONSTRAINT "BehaviourProfileVersion_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "BehaviourProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BehaviourProfileVersion" ADD CONSTRAINT "BehaviourProfileVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BehaviourProfileVersion" ADD CONSTRAINT "BehaviourProfileVersion_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES "BehaviourProfileVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BehaviourProfileVersion" ADD CONSTRAINT "BehaviourProfileVersion_seedMemoryVersionId_fkey" FOREIGN KEY ("seedMemoryVersionId") REFERENCES "SeedMemoryVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "BehaviourProfileVersion"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
