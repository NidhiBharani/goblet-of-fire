-- AlterTable
ALTER TABLE "ModelEntry" ADD COLUMN     "reported" JSONB;

-- CreateTable
CREATE TABLE "ModelSync" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "lastSyncedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ModelSync_pkey" PRIMARY KEY ("id")
);



