-- CreateTable
CREATE TABLE "SeedMemory" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SeedMemory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeedMemoryVersion" (
    "id" UUID NOT NULL,
    "seedMemoryId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "savedById" UUID,
    "startedFromId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "contentHash" TEXT NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "SeedMemoryVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SeedMemory_projectId_idx" ON "SeedMemory"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "SeedMemoryVersion_seedMemoryId_number_key" ON "SeedMemoryVersion"("seedMemoryId", "number");

-- AddForeignKey
ALTER TABLE "SeedMemory" ADD CONSTRAINT "SeedMemory_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeedMemoryVersion" ADD CONSTRAINT "SeedMemoryVersion_seedMemoryId_fkey" FOREIGN KEY ("seedMemoryId") REFERENCES "SeedMemory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeedMemoryVersion" ADD CONSTRAINT "SeedMemoryVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeedMemoryVersion" ADD CONSTRAINT "SeedMemoryVersion_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES "SeedMemoryVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "SeedMemoryVersion"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
