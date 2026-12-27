CREATE TABLE "ReportDecision" (
  id UUID PRIMARY KEY,
  "experimentId" UUID NOT NULL,
  number INTEGER NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('keep','drop','more_evidence')),
  reason TEXT NOT NULL,
  "accountId" UUID NOT NULL REFERENCES "Account"(id),
  name TEXT NOT NULL,
  at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  FOREIGN KEY ("experimentId", number) REFERENCES "ReportVersion"("experimentId", number)
);
CREATE INDEX "ReportDecision_experimentId_number_at_idx" ON "ReportDecision"("experimentId",number,at);
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "ReportDecision"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
