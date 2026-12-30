-- Removes combined configs, agent profiles, agents and the shared publications that preceded
-- model and harness configs (ADR-0021).

-- Refuse to discard a record that someone may want to move by hand. Nothing is changed then.
DO $$
DECLARE
  held text;
BEGIN
  SELECT string_agg(name, ', ') INTO held FROM (
    SELECT 'agents' AS name WHERE EXISTS (SELECT FROM "Agent")
    UNION ALL SELECT 'agent profiles' WHERE EXISTS (SELECT FROM "BehaviourProfile")
    UNION ALL SELECT 'live configs' WHERE EXISTS (SELECT FROM "LiveConfig")
    UNION ALL SELECT 'shared allowances' WHERE EXISTS (SELECT FROM "ApiLimits")
    UNION ALL SELECT 'combined configs'
      WHERE EXISTS (SELECT FROM "ConfigVersion" WHERE "modelConfigVersionId" IS NULL)
        OR EXISTS (SELECT FROM "Config" c WHERE NOT EXISTS (SELECT FROM "ConfigVersion" WHERE "configId" = c.id))
    UNION ALL SELECT 'edited or archived private configs'
      WHERE EXISTS (SELECT FROM "ConfigVersion" WHERE "startedFromId" IS NOT NULL)
        OR EXISTS (SELECT FROM "Config" WHERE "archivedAt" IS NOT NULL)
    UNION ALL SELECT 'deployments without a config'
      WHERE EXISTS (SELECT FROM "Deployment" WHERE "configVersionId" IS NULL)
    UNION ALL SELECT 'migrated deployment changes' WHERE EXISTS (
      SELECT FROM "DeploymentChange"
      WHERE "legacyLiveConfigId" IS NOT NULL
        OR num_nulls("configVersionId", enabled, "callsPerMinute", "dailySpendUsd") > 0)
    UNION ALL SELECT 'agent API keys' WHERE EXISTS (
      SELECT FROM "ApiKey"
      WHERE "agentId" IS NOT NULL OR "legacyArchivedAt" IS NOT NULL OR "deploymentId" IS NULL)
    UNION ALL SELECT 'agent chats'
      WHERE EXISTS (SELECT FROM "Chat" WHERE "agentId" IS NOT NULL OR config::jsonb->>'profileVersionId' IS NOT NULL)
        OR EXISTS (SELECT FROM "ChatReply" WHERE "agentId" IS NOT NULL)
    UNION ALL SELECT 'agent plans' WHERE EXISTS (
      SELECT FROM (SELECT plan FROM "Experiment" UNION ALL SELECT plan FROM "SavedSetup") p
      WHERE plan ? 'agentIds' OR plan ? 'sourceProfiles' OR plan #>> '{analysis,groupBy}' = 'agent'
        OR jsonb_path_exists(plan, '$.compared[*].verdictAgentIds'))
    UNION ALL SELECT 'plans without a matrix'
      WHERE EXISTS (
        SELECT FROM "Experiment"
        WHERE NOT plan ? 'matrix' AND (plan->>'baselineId' IS NOT NULL OR plan->'compared' <> '[]'))
        OR EXISTS (
        SELECT FROM "SavedSetup" WHERE plan->>'baselineId' IS NOT NULL OR plan->'compared' <> '[]')
    UNION ALL SELECT 'plans without execution settings' WHERE EXISTS (
      SELECT FROM (SELECT plan FROM "Experiment" UNION ALL SELECT plan FROM "SavedSetup") p
      WHERE NOT plan ? 'execution')
    UNION ALL SELECT 'trials without terms' WHERE EXISTS (SELECT FROM "Trial" WHERE terms IS NULL)
    UNION ALL SELECT 'failed trials without a rule label' WHERE EXISTS (
      SELECT FROM "Trial" t
      WHERE coalesce(
        (SELECT ending FROM "TrialScore" WHERE "trialId" = t.id AND number = 1),
        (SELECT ending FROM "Attempt" WHERE "trialId" = t.id ORDER BY number DESC LIMIT 1)
      )::text LIKE 'failed_%'
      AND NOT EXISTS (SELECT FROM "FailureLabel" WHERE "trialId" = t.id AND source = 'rule'))
    UNION ALL SELECT 'attempts without a start time'
      WHERE EXISTS (SELECT FROM "Attempt" WHERE "startedAt" IS NULL)
    UNION ALL SELECT 'project defaults grouped by agent' WHERE EXISTS (
      SELECT FROM "Project" WHERE "experimentDefaults" #>> '{analysis,groupBy}' = 'agent')
    UNION ALL SELECT 'reports on agents' WHERE EXISTS (
      SELECT FROM "ReportVersion"
      WHERE jsonb_path_exists(snapshot::jsonb, '$.agents[*]')
        OR jsonb_path_exists(snapshot::jsonb, '$.byAgent.*[*].agents[*]')
        OR jsonb_path_exists(snapshot::jsonb, '$.taskVersions[*].configs[*].profile ? (@ != null)'))
    UNION ALL SELECT 'incomplete reports' WHERE EXISTS (
      SELECT FROM "ReportVersion" WHERE NOT snapshot::jsonb ?& ARRAY['taskVersions', 'earlierExperiments'])
    UNION ALL SELECT 'task versions without part hashes' WHERE EXISTS (
      SELECT FROM "TaskVersion"
      WHERE NOT "partHashes" ?& ARRAY['question', 'reasoning', 'answer', 'criteria', 'checks'])
  ) found;
  IF held IS NOT NULL THEN
    RAISE EXCEPTION 'Move or delete these older records before this migration: %.', held;
  END IF;
END $$;

DROP VIEW managed_item, platform_item, platform_item_without_task_sets, config_profile_versions;
DROP FUNCTION
  managed_dependents(text, uuid),
  item_dependents(text, uuid),
  item_dependents_without_legacy_profiles(text, uuid),
  item_dependents_without_deployments(text, uuid),
  item_dependents_without_drafts(text, uuid),
  item_dependents_without_sets(text, uuid),
  item_dependents_without_locked_profiles(text, uuid);

-- These constants held no choice: every pair ran without a separate profile or agent.
CREATE FUNCTION pg_temp.without_profiles(document jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
BEGIN
  RETURN CASE jsonb_typeof(document)
    WHEN 'object' THEN (
      SELECT coalesce(jsonb_object_agg(field.key, pg_temp.without_profiles(field.value)), '{}')
      FROM jsonb_each(document) field
      WHERE field.key <> 'profiles' OR field.value <> '{"mode": "none"}')
    WHEN 'array' THEN (
      SELECT coalesce(jsonb_agg(pg_temp.without_profiles(item.value) ORDER BY item.place), '[]')
      FROM jsonb_array_elements(document) WITH ORDINALITY item(value, place))
    ELSE document
  END;
END $$;

ALTER TABLE "ConfigVersion" DISABLE TRIGGER insert_only;
UPDATE "ConfigVersion" SET settings = pg_temp.without_profiles(settings);
ALTER TABLE "ConfigVersion" ENABLE TRIGGER insert_only;
UPDATE "Experiment" SET plan = pg_temp.without_profiles(plan) WHERE plan ? 'matrix';
UPDATE "Chat" SET config =
  (pg_temp.without_profiles(config::jsonb) - ARRAY['profileVersionId', 'slug', 'version'])::json;
ALTER TABLE "ReportVersion" DISABLE TRIGGER insert_only;
UPDATE "ReportVersion" SET snapshot = (
  (pg_temp.without_profiles(snapshot::jsonb) - ARRAY['agents', 'byAgent']) || jsonb_build_object('taskVersions', (
    SELECT coalesce(jsonb_agg(task.value - 'configs' ORDER BY task.place), '[]')
    FROM jsonb_array_elements(snapshot::jsonb->'taskVersions') WITH ORDINALITY task(value, place)
  )))::json;
ALTER TABLE "ReportVersion" ENABLE TRIGGER insert_only;
DROP FUNCTION pg_temp.without_profiles(jsonb);

DROP TRIGGER slug ON "Agent";
DROP TRIGGER slug ON "Config";
DROP TRIGGER slug ON "Deployment";
DROP FUNCTION assign_slug();

ALTER TABLE "Task" DROP COLUMN "agentId";
ALTER TABLE "Trial"
  DROP COLUMN "profileVersionId",
  ALTER COLUMN terms SET NOT NULL;
ALTER TABLE "Attempt" ALTER COLUMN "startedAt" SET NOT NULL;
ALTER TABLE "Chat" DROP COLUMN "agentId";
ALTER TABLE "ChatReply" DROP COLUMN "agentId";
ALTER TABLE "ApiKey"
  DROP COLUMN "agentId",
  DROP COLUMN "legacyArchivedAt",
  ALTER COLUMN "deploymentId" SET NOT NULL;
ALTER TABLE "DeploymentChange"
  DROP COLUMN "legacyLiveConfigId",
  ALTER COLUMN "configVersionId" SET NOT NULL,
  ALTER COLUMN action DROP DEFAULT,
  ALTER COLUMN enabled SET NOT NULL,
  ALTER COLUMN "callsPerMinute" SET NOT NULL,
  ALTER COLUMN "dailySpendUsd" SET NOT NULL;
ALTER TABLE "Deployment"
  DROP COLUMN "legacyAgentId",
  DROP COLUMN slug,
  DROP CONSTRAINT "Deployment_check",
  ALTER COLUMN "configVersionId" SET NOT NULL;
ALTER TABLE "Config"
  DROP COLUMN slug,
  DROP COLUMN "archivedAt",
  DROP COLUMN "archivedById";
ALTER TABLE "ConfigVersion"
  DROP CONSTRAINT complete_config_selection,
  DROP COLUMN "startedFromId",
  ALTER COLUMN "modelConfigVersionId" SET NOT NULL,
  ALTER COLUMN "harnessConfigVersionId" SET NOT NULL,
  ALTER COLUMN "modelEntryVersionId" SET NOT NULL,
  ALTER COLUMN "harnessSettings" SET NOT NULL;

DROP TABLE "LegacyDeploymentProfile", "LiveConfig", "ApiLimits", "Agent", "BehaviourProfileVersion", "BehaviourProfile";
-- No column used it. A project role is text, since an admin can add one.
DROP TYPE "Role";

CREATE OR REPLACE FUNCTION library_snapshots(k text, item uuid) RETURNS TABLE(id uuid, parent uuid)
    LANGUAGE sql STABLE
    AS $$
 SELECT DISTINCT v.id,v."configId" FROM library_pins(k,item) p
 JOIN "Config" c ON c."projectId"=p.project JOIN "ConfigVersion" v ON v."configId"=c.id
 WHERE (k='model_config' AND v."modelConfigVersionId"=p.pin) OR
   (k='harness_config' AND v."harnessConfigVersionId"=p.pin) OR
   v."harnessSettings" @> (p.resolved->'harnessSettings')
$$;

-- What still uses an experiment, a task or the private config of a run.
CREATE FUNCTION item_dependents(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
    LANGUAGE plpgsql STABLE
    AS $$
#variable_conflict use_column
BEGIN
 RETURN QUERY
 WITH members AS (
   SELECT t.id FROM "Trial" t JOIN "Run" r ON r.id=t."runId" WHERE k='experiment' AND r."experimentId"=item
 ), evidence AS (
   SELECT m.id FROM members m
   UNION ALL SELECT t.id FROM "Trial" t JOIN "CrossCheck" c ON c.id=t."crossCheckId"
   WHERE c."trialId" IN (SELECT * FROM members)
 ), configs AS (SELECT c.id FROM "ConfigVersion" c WHERE k='config' AND c."configId"=item),
 tasks AS (SELECT v.id FROM "TaskVersion" v WHERE k='task' AND v."taskId"=item),
 trials AS (
   SELECT t.id,t."runId" FROM "Trial" t WHERE t."configVersionId" IN (SELECT * FROM configs)
   OR t."taskVersionId" IN (SELECT * FROM tasks)
   OR EXISTS (SELECT FROM "TrialScore" s WHERE s."trialId"=t.id AND s."taskVersionId" IN (SELECT * FROM tasks))
 ),
 runs AS (
   SELECT r.* FROM "Run" r WHERE r."configVersionId" IN (SELECT * FROM configs)
   OR r.id IN (SELECT "runId" FROM trials)
 )
 SELECT 'experiment',e.id,e.name FROM "Experiment" e WHERE k='experiment' AND
 (e."repeatedFromId"=item OR e."followsId"=item OR (e.id=item AND e.state IN ('running','paused')))
 UNION ALL SELECT 'calibration_reply',a.id,'Calibration reply '||a.number FROM "AddedReply" a
 WHERE a."trialId" IN (SELECT * FROM evidence)
 UNION ALL SELECT 'suggestion_response',s."trialId",'Suggestion response on trial '||s."trialId"
 FROM "SuggestionResponse" s WHERE s."trialId" IN (SELECT * FROM evidence)
 OR EXISTS (SELECT FROM jsonb_array_elements(s.evidence->'basedOn') source JOIN evidence e ON e.id::text=source->>'trialId')
 UNION ALL SELECT 'report_decision',d.id,e.name||' decision on report '||d.number FROM "ReportDecision" d
 JOIN "Experiment" e ON e.id=d."experimentId" WHERE k='experiment' AND e.id=item
 UNION ALL SELECT 'report',e.id,e.name||' report '||v.number FROM "ReportVersion" v
 JOIN "Experiment" e ON e.id=v."experimentId" WHERE (k='experiment' AND e.id=item) OR e.id IN (SELECT "experimentId" FROM runs)
 UNION ALL SELECT 'run',r.id,e.name||' run '||r.number FROM runs r JOIN "Experiment" e ON r."experimentId"=e.id
 UNION ALL SELECT 'trial',t.id,'Trial '||t.id FROM trials t
 UNION ALL SELECT 'chat',c.id,'Chat '||c.id FROM "Chat" c WHERE c."configVersionId" IN (SELECT * FROM configs)
 UNION ALL SELECT 'task_set',v.id,s.name||' version '||v.number FROM "TaskSetVersion" v JOIN "TaskSet" s ON s.id=v."setId"
 WHERE EXISTS (SELECT FROM tasks t WHERE t.id=ANY(v."taskVersionIds"));
END $$;

CREATE FUNCTION managed_dependents(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
    LANGUAGE plpgsql STABLE
    AS $$
#variable_conflict use_column
BEGIN
 IF k='deployment' THEN
   RETURN QUERY SELECT 'chat'::text,c.id,'Chat'::text FROM "Chat" c WHERE c."deploymentId"=item
     UNION ALL SELECT 'api_key',a.id,a.name FROM "ApiKey" a WHERE a."deploymentId"=item
     UNION ALL SELECT 'deployment',d.id,d.name FROM "Deployment" d WHERE d.id=item AND d.enabled;
 ELSIF k IN ('model_config','harness_config','skill','seed_memory') THEN
   RETURN QUERY WITH pins AS (SELECT * FROM library_pins(k,item)),
     snapshots AS (SELECT * FROM library_snapshots(k,item))
   SELECT 'harness_config'::text,h.id,h.name FROM pins p JOIN "HarnessConfig" h ON h."projectId"=p.project
     JOIN "HarnessConfigVersion" v ON v."configId"=h.id WHERE v.settings @> (p.resolved->'harnessSettings')
   UNION SELECT 'project_defaults',b.id,b.name FROM pins p JOIN "Project" b ON b.id=p.project WHERE b."experimentDefaults" @> p.resolved
   UNION SELECT 'saved_setup',s.id,s.name FROM pins p JOIN "SavedSetup" s ON s."projectId"=p.project
     WHERE s.plan->'matrixRequest' @> p.request
   UNION SELECT 'experiment',e.id,e.name FROM pins p JOIN "Experiment" e ON e."projectId"=p.project
     WHERE e.plan #> '{matrix,request}' @> p.request OR
       e.plan #> '{matrix,cells}' @> jsonb_build_array(jsonb_build_object('selected',true,'resolved',p.resolved))
   UNION SELECT 'chat',c.id,'Chat' FROM pins p JOIN "Chat" c ON c."projectId"=p.project WHERE c.config::jsonb @> p.resolved
   UNION SELECT 'deployment',d.id,d.name FROM snapshots s JOIN "DeploymentChange" h ON h."configVersionId"=s.id
     JOIN "Deployment" d ON d.id=h."deploymentId"
   UNION SELECT dep.* FROM snapshots s CROSS JOIN LATERAL item_dependents('config',s.parent) dep;
 ELSE
   RETURN QUERY SELECT * FROM item_dependents(k,item);
 END IF;
END $$;

-- Only a scoped delete transaction can remove an unused item's versions.
CREATE OR REPLACE FUNCTION refuse_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP = 'DELETE' AND current_setting('goblet.delete_item', true) = 'on'
    AND TG_TABLE_NAME IN ('ConfigVersion','TaskVersion','Diagnosis','RevisedResults','FailureLabel','PlatformModelCall',
                          'ModelConfigVersion','HarnessConfigVersion','SkillVersion','SeedMemoryVersion','DeploymentChange')
 THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'A row of "%" is never changed or deleted. Add a new one.', TG_TABLE_NAME;
END $$;

CREATE VIEW platform_item AS
 SELECT 'experiment'::text AS kind, id, name, "ownerId", "projectId", "archivedAt", "archivedById"
 FROM "Experiment"
 UNION ALL
 SELECT 'task', id, name, "ownerId", "projectId", "archivedAt", "archivedById"
 FROM "Task"
 UNION ALL
 SELECT 'task_set', s.id, s.name, p."createdById", s."projectId", s."archivedAt", s."archivedById"
 FROM "TaskSet" s JOIN "Project" p ON s."projectId" = p.id
 WHERE s.id <> s."projectId";

CREATE VIEW managed_item AS
 SELECT i.kind, i.id, i.name, i."ownerId", i."projectId", i."archivedAt", i."archivedById",
        coalesce(t.disabled, s.disabled, false) AS disabled
 FROM platform_item i
 LEFT JOIN "Task" t ON i.kind = 'task' AND i.id = t.id
 LEFT JOIN "TaskSet" s ON i.kind = 'task_set' AND i.id = s.id
 UNION ALL
 SELECT 'model_config', id, name, "ownerId", "projectId", "archivedAt", "archivedById", disabled
 FROM "ModelConfig"
 UNION ALL
 SELECT 'harness_config', id, name, "ownerId", "projectId", "archivedAt", "archivedById", disabled
 FROM "HarnessConfig"
 UNION ALL
 SELECT 'skill', s.id, s.name, v."savedById", s."projectId", s."archivedAt", s."archivedById", s.disabled
 FROM "Skill" s LEFT JOIN "SkillVersion" v ON v."skillId" = s.id AND v.number = 1
 UNION ALL
 SELECT 'seed_memory', s.id, s.name, v."savedById", s."projectId", s."archivedAt", s."archivedById", s.disabled
 FROM "SeedMemory" s LEFT JOIN "SeedMemoryVersion" v ON v."seedMemoryId" = s.id AND v.number = 1
 UNION ALL
 SELECT 'saved_setup', id, name, "ownerId", "projectId", "archivedAt", "archivedById", disabled
 FROM "SavedSetup"
 UNION ALL
 SELECT 'deployment', d.id, d.name,
        (SELECT "changedById" FROM "DeploymentChange"
         WHERE "deploymentId" = d.id AND action = 'created' ORDER BY id LIMIT 1),
        d."projectId", d."archivedAt", d."archivedById", NOT d.enabled
 FROM "Deployment" d;
