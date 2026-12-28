BEGIN;
-- Old publication events retain their original actor, time and version.
-- Unpublished endpoints can have limits set before a version is selected.
ALTER TABLE "DeploymentChange"
  ALTER COLUMN "configVersionId" DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS action text NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS enabled boolean,
  ADD COLUMN IF NOT EXISTS "callsPerMinute" integer,
  ADD COLUMN IF NOT EXISTS "dailySpendUsd" decimal(65,30),
  ADD COLUMN IF NOT EXISTS "restoredFromId" integer;

DO $$
BEGIN
  IF to_regprocedure('item_dependents_without_deployments(text,uuid)') IS NULL THEN
    ALTER FUNCTION item_dependents(text, uuid) RENAME TO item_dependents_without_deployments;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION item_dependents(k text, item uuid) RETURNS TABLE(kind text,id uuid,name text)
LANGUAGE sql STABLE AS $$
  SELECT * FROM item_dependents_without_deployments(k,item)
  UNION
  SELECT 'live_config',v.id,d.name FROM "DeploymentChange" h
  JOIN "Deployment" d ON d.id=h."deploymentId"
  JOIN "ConfigVersion" v ON v.id=h."configVersionId"
  WHERE k='config' AND v."configId"=item AND h."legacyLiveConfigId" IS NULL
$$;
-- The old server used the latest profile when the saved mapping lacked an
-- entry, including on versions predating profile settings. Only a recorded
-- conversation can establish what that fallback actually served.
CREATE TABLE IF NOT EXISTS "LegacyDeploymentProfile" (
  "deploymentId" uuid NOT NULL REFERENCES "Deployment"(id),
  "configVersionId" uuid NOT NULL REFERENCES "ConfigVersion"(id),
  "profileVersionId" uuid REFERENCES "BehaviourProfileVersion"(id),
  PRIMARY KEY ("deploymentId","configVersionId")
);
WITH published AS (
  SELECT DISTINCT d.id AS deployment, d."projectId", d."legacyAgentId", v.id AS version, v.settings
  FROM "DeploymentChange" h
  JOIN "Deployment" d ON d.id=h."deploymentId"
  JOIN "ConfigVersion" v ON v.id=h."configVersionId"
  JOIN "Config" c ON c.id=v."configId" AND c."projectId"=d."projectId"
  WHERE h."legacyLiveConfigId" IS NOT NULL
    AND coalesce(v.settings #>> '{profiles,mode}','each_agents_own') IN ('each_agents_own','named')
), mapped AS (
  -- Named publications also prove prior use on this exact harness build.
  SELECT deployment, version, "projectId", settings #> '{profiles,profileVersionId}' AS choice
  FROM published WHERE settings #>> '{profiles,mode}'='named'
  UNION ALL
  SELECT deployment, version, "projectId", entry->'profileVersionId' AS choice
  FROM published p
  CROSS JOIN LATERAL jsonb_array_elements(p.settings #> '{profiles,versions}') entry
  WHERE entry->>'agentId'=p."legacyAgentId"::text
), choices AS (
  SELECT * FROM mapped
  UNION ALL
  -- Chat and API shared the same publication. Keep JSON null distinct from
  -- a missing field, and do not use evidence from a different agent or version.
  SELECT p.deployment, p.version, p."projectId", c.config::jsonb->'profileVersionId'
  FROM published p JOIN "Chat" c ON c."projectId"=p."projectId"
    AND c."agentId"=p."legacyAgentId" AND c."configVersionId"=p.version
  WHERE NOT EXISTS (SELECT FROM mapped m WHERE m.deployment=p.deployment AND m.version=p.version)
)
INSERT INTO "LegacyDeploymentProfile" ("deploymentId","configVersionId","profileVersionId")
SELECT deployment, version, min(pv.id::text)::uuid
FROM choices x
LEFT JOIN "BehaviourProfileVersion" pv ON pv.id::text=x.choice #>> '{}'
LEFT JOIN "BehaviourProfile" p ON p.id=pv."profileId" AND p."projectId"=x."projectId"
GROUP BY deployment, version
HAVING count(DISTINCT choice)=1 AND count(choice)=count(*)
   AND bool_and(choice='null'::jsonb OR p.id IS NOT NULL)
ON CONFLICT DO NOTHING;

-- Disabling is safe to retry. Do not switch or enable a deployment on upgrade.
UPDATE "Deployment" d SET enabled=false FROM "ConfigVersion" v
WHERE d."configVersionId"=v.id AND coalesce(v.settings #>> '{profiles,mode}','each_agents_own')='each_agents_own'
AND NOT EXISTS (SELECT FROM "LegacyDeploymentProfile" p
                WHERE p."deploymentId"=d.id AND p."configVersionId"=v.id);

-- Archiving used to block authentication independently of key revocation.
-- Keep that restriction on these keys even if an operator enables the deployment.
ALTER TABLE "ApiKey" ADD COLUMN IF NOT EXISTS "legacyArchivedAt" timestamptz(3);
UPDATE "ApiKey" k SET "legacyArchivedAt"=a."archivedAt" FROM "Agent" a
WHERE k."agentId"=a.id AND a."archivedAt" IS NOT NULL AND k."legacyArchivedAt" IS NULL;
COMMIT;
