-- A harness name spans its builds. Do not guess when no use, or more than
-- one harness, was recorded. Historical config and trial rows remain intact.
ALTER TABLE "BehaviourProfile" ADD COLUMN IF NOT EXISTS "harnessName" text;

WITH uses AS (
  SELECT p."profileId", b.name
  FROM "ConfigVersion" v
  JOIN "HarnessBuild" b ON b.id = v."harnessBuildId"
  CROSS JOIN LATERAL (
    SELECT v.settings #>> '{profiles,profileVersionId}' AS id
    UNION ALL
    SELECT entry->>'profileVersionId'
    FROM jsonb_array_elements(v.settings #> '{profiles,versions}') entry
  ) held
  JOIN "BehaviourProfileVersion" p ON p.id = held.id::uuid
), unambiguous AS (
  SELECT "profileId", min(name) AS harness
  FROM uses GROUP BY "profileId" HAVING count(DISTINCT name) = 1
)
UPDATE "BehaviourProfile" p SET "harnessName" = u.harness
FROM unambiguous u WHERE p.id = u."profileId" AND p."harnessName" IS NULL;
