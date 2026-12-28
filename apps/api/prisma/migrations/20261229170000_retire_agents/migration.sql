BEGIN;

-- Keep the scope of the read grant. Editing an agent never conferred the
-- right to deploy a config, change limits or manage keys.
UPDATE "CustomRole" SET grants = (grants - 'agent.view' - 'agent.edit') ||
  CASE WHEN grants ? 'agent.view'
       THEN jsonb_build_object('deployment.view', grants->'agent.view')
       ELSE '{}'::jsonb END
WHERE grants ?| ARRAY['agent.view','agent.edit'];

-- The task set union in platform_item remains in effect. No cleanup or
-- ownership operation may change an old agent and its integration history.
CREATE OR REPLACE VIEW platform_item_without_task_sets AS
 SELECT 'experiment'::text kind,id,name,"ownerId","projectId","archivedAt","archivedById" FROM "Experiment"
 UNION ALL SELECT 'config',id,name,"ownerId","projectId","archivedAt","archivedById" FROM "Config"
 UNION ALL SELECT 'profile',id,name,"ownerId","projectId","archivedAt","archivedById" FROM "BehaviourProfile"
 UNION ALL SELECT 'task',id,name,"ownerId","projectId","archivedAt","archivedById" FROM "Task";

-- Keep the old reference intact even when no published config points at it.
DO $$
BEGIN
  IF to_regprocedure('item_dependents_without_legacy_profiles(text,uuid)') IS NULL THEN
    ALTER FUNCTION item_dependents(text, uuid) RENAME TO item_dependents_without_legacy_profiles;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION item_dependents(k text, item uuid) RETURNS TABLE(kind text,id uuid,name text)
LANGUAGE sql STABLE AS $$
  SELECT * FROM item_dependents_without_legacy_profiles(k,item)
  UNION ALL
  SELECT 'historical_agent',a.id,a.name FROM "Agent" a WHERE k='profile' AND a."profileId"=item
$$;

COMMIT;
