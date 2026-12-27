ALTER TABLE "ProjectRole" ALTER COLUMN role TYPE text USING role::text;
ALTER TABLE "Invitation" ALTER COLUMN role TYPE text USING role::text;
CREATE TABLE "CustomRole" (id uuid PRIMARY KEY, name text NOT NULL UNIQUE, grants jsonb NOT NULL);
CREATE TABLE "ActivityEntry" (
 id uuid PRIMARY KEY, at timestamptz(3) DEFAULT clock_timestamp() NOT NULL,
 "accountId" uuid NOT NULL, "personName" text NOT NULL, action text NOT NULL,
 "targetKind" text NOT NULL, "targetId" uuid NOT NULL, "targetName" text NOT NULL,
 "projectId" uuid, detail text NOT NULL DEFAULT ''
);
CREATE INDEX "ActivityEntry_at_id_idx" ON "ActivityEntry"(at,id);
CREATE FUNCTION protect_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Activity is insert-only';
END $$;
CREATE TRIGGER activity_history BEFORE UPDATE OR DELETE OR TRUNCATE ON "ActivityEntry"
 FOR EACH STATEMENT EXECUTE FUNCTION protect_activity();
