-- AlterTable
ALTER TABLE "Attempt" ADD COLUMN     "networkUse" JSONB;

-- AlterTable
ALTER TABLE "Trial" ADD COLUMN     "allowedDomains" TEXT[];
