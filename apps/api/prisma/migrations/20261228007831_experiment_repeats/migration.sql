ALTER TABLE "Experiment"
    ADD COLUMN "repeatedFromId" UUID REFERENCES "Experiment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD COLUMN "repeatChanges" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "repeatTokenLimit" INTEGER;
CREATE INDEX "Experiment_repeatedFromId_idx" ON "Experiment"("repeatedFromId");
