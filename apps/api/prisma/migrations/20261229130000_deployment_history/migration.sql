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
-- Freeze only published mappings. A missing entry previously meant no
-- profile in Chat, even if the agent later acquired a profile. Never look up
-- today's agent or infer a choice from a different publication.
CREATE TABLE IF NOT EXISTS "LegacyDeploymentProfile" (
  "deploymentId" uuid NOT NULL REFERENCES "Deployment"(id),
  "configVersionId" uuid NOT NULL REFERENCES "ConfigVersion"(id),
  "profileVersionId" uuid REFERENCES "BehaviourProfileVersion"(id),
  PRIMARY KEY ("deploymentId","configVersionId")
);
INSERT INTO "LegacyDeploymentProfile" ("deploymentId","configVersionId","profileVersionId")
SELECT d.id,v.id,min(pv.id::text)::uuid
FROM "DeploymentChange" h
JOIN "Deployment" d ON d.id=h."deploymentId"
JOIN "ConfigVersion" v ON v.id=h."configVersionId"
JOIN "Config" c ON c.id=v."configId" AND c."projectId"=d."projectId"
LEFT JOIN LATERAL jsonb_array_elements(v.settings #> '{profiles,versions}') choice
  ON (choice->>'agentId')::uuid=d."legacyAgentId"
LEFT JOIN "BehaviourProfileVersion" pv ON pv.id=(choice->>'profileVersionId')::uuid
LEFT JOIN "BehaviourProfile" p ON p.id=pv."profileId" AND p."projectId"=d."projectId"
WHERE h."legacyLiveConfigId" IS NOT NULL AND v.settings #>> '{profiles,mode}'='each_agents_own'
GROUP BY d.id,v.id
HAVING count(DISTINCT pv.id)<=1 AND count(choice)=count(p.id)
ON CONFLICT DO NOTHING;

-- Disabling is safe to retry. Do not switch or enable a deployment on upgrade.
UPDATE "Deployment" d SET enabled=false FROM "ConfigVersion" v
WHERE d."configVersionId"=v.id AND v.settings #>> '{profiles,mode}'='each_agents_own'
AND NOT EXISTS (SELECT FROM "LegacyDeploymentProfile" p
                WHERE p."deploymentId"=d.id AND p."configVersionId"=v.id);
COMMIT;
