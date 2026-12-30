CREATE TABLE "TracePrice" (
  "experimentId" UUID NOT NULL REFERENCES "Experiment"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "modelEntryVersionId" UUID NOT NULL REFERENCES "ModelEntryVersion"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "inputPerMillion" DECIMAL(65,30) NOT NULL CHECK ("inputPerMillion" >= 0),
  "cachedPerMillion" DECIMAL(65,30) NOT NULL CHECK ("cachedPerMillion" >= 0),
  "outputPerMillion" DECIMAL(65,30) NOT NULL CHECK ("outputPerMillion" >= 0),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("experimentId", "modelEntryVersionId")
);
