-- A config version locks either one named profile or one version for each agent.
-- Archived configs still need these versions when restored.
CREATE VIEW config_profile_versions AS
SELECT c.id AS "configId", c."projectId", c."archivedAt", c.name,
       p.id AS "profileVersionId", p."profileId"
FROM "Config" c
JOIN "ConfigVersion" v ON v."configId" = c.id
CROSS JOIN LATERAL (
  SELECT v.settings #>> '{profiles,profileVersionId}' AS id
  UNION ALL
  SELECT entry->>'profileVersionId'
  FROM jsonb_array_elements(v.settings #> '{profiles,versions}') entry
) held
JOIN "BehaviourProfileVersion" p ON p.id = held.id::uuid;

ALTER FUNCTION item_dependents(text, uuid) RENAME TO item_dependents_without_locked_profiles;

CREATE FUNCTION item_dependents(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
LANGUAGE sql STABLE AS $$
  SELECT * FROM item_dependents_without_locked_profiles(k, item)
  UNION ALL
  SELECT DISTINCT 'config', p."configId", p.name
  FROM config_profile_versions p
  WHERE k = 'profile' AND p."profileId" = item
$$;
