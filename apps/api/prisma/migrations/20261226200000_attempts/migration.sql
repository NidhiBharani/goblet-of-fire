-- AlterTable
ALTER TABLE "Attempt" ADD COLUMN     "output" JSON;

-- AlterTable
ALTER TABLE "TraceEvent" ALTER COLUMN "event" SET DATA TYPE JSON;

-- AlterTable
ALTER TABLE "Trial" ADD COLUMN     "networkPolicy" "NetworkPolicy";
