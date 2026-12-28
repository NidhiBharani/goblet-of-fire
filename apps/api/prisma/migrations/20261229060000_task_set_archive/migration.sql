BEGIN;

ALTER TABLE "TaskSet"
  ADD COLUMN IF NOT EXISTS "archivedAt" timestamptz(3),
  ADD COLUMN IF NOT EXISTS "archivedById" uuid REFERENCES "Account"(id);

-- Set lifecycle belongs to the project. Project tasks is always available.
DO $$
BEGIN
  IF to_regclass('platform_item_without_task_sets') IS NULL THEN
    ALTER VIEW platform_item RENAME TO platform_item_without_task_sets;
  END IF;
END $$;
CREATE OR REPLACE VIEW platform_item AS
  SELECT * FROM platform_item_without_task_sets
  UNION ALL
  SELECT 'task_set',s.id,s.name,p."createdById",s."projectId",s."archivedAt",s."archivedById"
    FROM "TaskSet" s JOIN "Project" p ON s."projectId"=p.id
    WHERE s.id <> s."projectId";

COMMIT;
