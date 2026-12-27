CREATE TABLE "DeletedSpend" (
  "projectId" uuid NOT NULL REFERENCES "Project"(id),
  month text NOT NULL,
  purpose text NOT NULL,
  usd numeric NOT NULL,
  unknown bigint NOT NULL,
  PRIMARY KEY ("projectId", month, purpose)
);
