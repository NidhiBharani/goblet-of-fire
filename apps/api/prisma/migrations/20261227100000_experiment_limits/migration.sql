-- CreateTable
CREATE TABLE "ExperimentLimitsVersion" (
    "number" INTEGER NOT NULL,
    "minutesPerTrial" INTEGER NOT NULL,
    "tokensPerTrial" INTEGER NOT NULL,
    "concurrentTrials" INTEGER NOT NULL,
    "processors" INTEGER NOT NULL,
    "memoryGb" INTEGER NOT NULL,
    "diskGb" INTEGER NOT NULL,
    "addresses" TEXT[],
    "savedById" UUID,
    "savedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExperimentLimitsVersion_pkey" PRIMARY KEY ("number")
);

-- AddForeignKey
ALTER TABLE "ExperimentLimitsVersion" ADD CONSTRAINT "ExperimentLimitsVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A version never changes, so a refusal can always name who set a limit.
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "ExperimentLimitsVersion"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

-- What the platform starts with, from docs/prd/settings.md. No person saved it.
INSERT INTO "ExperimentLimitsVersion"
  ("number", "minutesPerTrial", "tokensPerTrial", "concurrentTrials", "processors", "memoryGb", "diskGb", "addresses")
  VALUES (1, 30, 500000, 8, 4, 8, 20, '{}');
