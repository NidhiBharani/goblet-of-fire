CREATE TABLE "EmailOptOut" (
 "accountId" uuid NOT NULL REFERENCES "Account"(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind NOT IN ('email_confirmation','password_reset','invitation','access_change')),
 PRIMARY KEY ("accountId",kind)
);
ALTER TABLE "Project" ADD COLUMN demo boolean NOT NULL DEFAULT false;
