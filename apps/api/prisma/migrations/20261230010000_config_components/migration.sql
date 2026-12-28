-- AlterTable
ALTER TABLE "ConfigVersion" ADD COLUMN     "harnessConfigVersionId" UUID,
ADD COLUMN     "harnessSettings" JSONB,
ADD COLUMN     "modelConfigVersionId" UUID,
ADD COLUMN     "modelEntryVersionId" UUID;

-- AlterTable
ALTER TABLE "Skill" ADD COLUMN     "archivedAt" TIMESTAMPTZ(3),
ADD COLUMN     "archivedById" UUID;

-- AlterTable
ALTER TABLE "SeedMemory" ADD COLUMN     "archivedAt" TIMESTAMPTZ(3),
ADD COLUMN     "archivedById" UUID;

-- CreateTable
CREATE TABLE "ModelConfig" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "ownerId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMPTZ(3),
    "archivedById" UUID,

    CONSTRAINT "ModelConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModelConfigVersion" (
    "id" UUID NOT NULL,
    "configId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "savedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedFromId" UUID,
    "modelEntryVersionId" UUID NOT NULL,
    "settings" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,

    CONSTRAINT "ModelConfigVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HarnessConfig" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "ownerId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMPTZ(3),
    "archivedById" UUID,

    CONSTRAINT "HarnessConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HarnessConfigVersion" (
    "id" UUID NOT NULL,
    "configId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "savedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedFromId" UUID,
    "harnessBuildId" UUID NOT NULL,
    "settings" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,

    CONSTRAINT "HarnessConfigVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ModelConfig_projectId_idx" ON "ModelConfig"("projectId");

-- CreateIndex
CREATE INDEX "ModelConfigVersion_modelEntryVersionId_idx" ON "ModelConfigVersion"("modelEntryVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "ModelConfigVersion_configId_number_key" ON "ModelConfigVersion"("configId", "number");

-- CreateIndex
CREATE INDEX "HarnessConfig_projectId_idx" ON "HarnessConfig"("projectId");

-- CreateIndex
CREATE INDEX "HarnessConfigVersion_harnessBuildId_idx" ON "HarnessConfigVersion"("harnessBuildId");

-- CreateIndex
CREATE UNIQUE INDEX "HarnessConfigVersion_configId_number_key" ON "HarnessConfigVersion"("configId", "number");

-- CreateIndex
CREATE INDEX "ConfigVersion_harnessConfigVersionId_idx" ON "ConfigVersion"("harnessConfigVersionId");

-- CreateIndex
CREATE INDEX "ConfigVersion_modelConfigVersionId_idx" ON "ConfigVersion"("modelConfigVersionId");

-- AddForeignKey
ALTER TABLE "ModelConfig" ADD CONSTRAINT "ModelConfig_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelConfig" ADD CONSTRAINT "ModelConfig_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelConfig" ADD CONSTRAINT "ModelConfig_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelConfigVersion" ADD CONSTRAINT "ModelConfigVersion_configId_fkey" FOREIGN KEY ("configId") REFERENCES "ModelConfig"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelConfigVersion" ADD CONSTRAINT "ModelConfigVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelConfigVersion" ADD CONSTRAINT "ModelConfigVersion_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES "ModelConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelConfigVersion" ADD CONSTRAINT "ModelConfigVersion_modelEntryVersionId_fkey" FOREIGN KEY ("modelEntryVersionId") REFERENCES "ModelEntryVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HarnessConfig" ADD CONSTRAINT "HarnessConfig_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HarnessConfig" ADD CONSTRAINT "HarnessConfig_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HarnessConfig" ADD CONSTRAINT "HarnessConfig_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HarnessConfigVersion" ADD CONSTRAINT "HarnessConfigVersion_configId_fkey" FOREIGN KEY ("configId") REFERENCES "HarnessConfig"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HarnessConfigVersion" ADD CONSTRAINT "HarnessConfigVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HarnessConfigVersion" ADD CONSTRAINT "HarnessConfigVersion_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES "HarnessConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HarnessConfigVersion" ADD CONSTRAINT "HarnessConfigVersion_harnessBuildId_fkey" FOREIGN KEY ("harnessBuildId") REFERENCES "HarnessBuild"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfigVersion" ADD CONSTRAINT "ConfigVersion_modelEntryVersionId_fkey" FOREIGN KEY ("modelEntryVersionId") REFERENCES "ModelEntryVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfigVersion" ADD CONSTRAINT "ConfigVersion_harnessConfigVersionId_fkey" FOREIGN KEY ("harnessConfigVersionId") REFERENCES "HarnessConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfigVersion" ADD CONSTRAINT "ConfigVersion_modelConfigVersionId_fkey" FOREIGN KEY ("modelConfigVersionId") REFERENCES "ModelConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "ModelConfigVersion"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "HarnessConfigVersion"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

ALTER TABLE "ConfigVersion" ADD CONSTRAINT complete_config_selection CHECK (
  num_nonnulls("modelConfigVersionId", "harnessConfigVersionId", "modelEntryVersionId", "harnessSettings") IN (0, 4)
);
