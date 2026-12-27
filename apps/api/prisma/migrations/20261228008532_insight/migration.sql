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

CREATE TABLE "AddedReply" (
  id UUID PRIMARY KEY,
  number SERIAL UNIQUE,
  "trialId" UUID UNIQUE NOT NULL,
  "accountId" UUID NOT NULL REFERENCES "Account"(id),
  "knownBad" BOOLEAN NOT NULL,
  state TEXT NOT NULL DEFAULT 'marking' CHECK(state IN ('marking','labelled')),
  evidence JSON NOT NULL,
  marks JSONB NOT NULL DEFAULT '[]'
);
ALTER SEQUENCE "AddedReply_number_seq" RESTART WITH 31;
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "AddedReply"
  FOR EACH ROW WHEN (OLD.state='labelled') EXECUTE FUNCTION refuse_change();
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "CalibrationLabel"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

CREATE TABLE "SuggestionResponse" (
  "trialId" UUID NOT NULL REFERENCES "Trial"(id),
  "suggestionId" TEXT NOT NULL,
  "byId" UUID NOT NULL REFERENCES "Account"(id),
  at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  reason TEXT,
  evidence JSONB NOT NULL,
  PRIMARY KEY ("trialId","suggestionId")
);
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "SuggestionResponse"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
ALTER TABLE "Diagnosis" ADD COLUMN "suggestionId" TEXT,
  ADD FOREIGN KEY ("trialId","suggestionId") REFERENCES "SuggestionResponse"("trialId","suggestionId");
