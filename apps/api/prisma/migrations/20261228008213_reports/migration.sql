CREATE TABLE "ReportDraft" (
  "experimentId" UUID PRIMARY KEY REFERENCES "Experiment"("id"),
  "text" JSONB NOT NULL
);
CREATE TABLE "ReportVersion" (
  "experimentId" UUID NOT NULL REFERENCES "Experiment"("id"),
  "number" INTEGER NOT NULL,
  "publishedById" UUID NOT NULL REFERENCES "Account"("id"),
  "publishedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  "snapshot" JSON NOT NULL,
  PRIMARY KEY ("experimentId","number")
);
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "ReportVersion"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
