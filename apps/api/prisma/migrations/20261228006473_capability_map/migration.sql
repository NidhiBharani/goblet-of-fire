-- CreateEnum
CREATE TYPE "CapabilityKind" AS ENUM ('adapter', 'model_family', 'pair');

-- CreateTable
CREATE TABLE "CapabilityEntry" (
    "id" UUID NOT NULL,
    "kind" "CapabilityKind" NOT NULL,
    "name" TEXT NOT NULL,
    "harnessVersions" TEXT[],
    "entry" JSONB NOT NULL,
    "number" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "savedById" UUID,
    "startedFromId" UUID,
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CapabilityEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CapabilityEntry_kind_name_number_key" ON "CapabilityEntry"("kind", "name", "number");

-- AddForeignKey
ALTER TABLE "CapabilityEntry" ADD CONSTRAINT "CapabilityEntry_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;


CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "CapabilityEntry"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
