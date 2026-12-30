-- A group of tasks has figures and no verdict. Every plan without agents gave each group the same
-- constant: No verdict, not planned. Remove it from the stored results (ADR-0021).
BEGIN;

-- Refuse to discard a verdict that a group really had. Nothing is changed then.
DO $$
DECLARE
  held text;
BEGIN
  SELECT string_agg(DISTINCT name, ', ') INTO held FROM (
    SELECT 'experiment results' AS name, jsonb_build_array(request, "countedAsFailures", "leftOut") AS document
      FROM "ExperimentResults"
    UNION ALL SELECT 'score versions', results::jsonb FROM "ScoreVersion"
    UNION ALL SELECT 'revised results', results::jsonb FROM "RevisedResults"
    UNION ALL SELECT 'reports', snapshot::jsonb FROM "ReportVersion"
  ) stored
  WHERE jsonb_path_exists(document, '$.**.planned_groups[*]')
    OR jsonb_path_exists(document, '$.**.comparisons[*].groups[*].verdict ? (@ != "no_verdict")');
  IF held IS NOT NULL THEN
    RAISE EXCEPTION 'Move or delete the records with a verdict for a group before this migration: %.', held;
  END IF;
END $$;

CREATE FUNCTION pg_temp.without_group_verdicts(document jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    AS $$
BEGIN
  RETURN CASE jsonb_typeof(document)
    WHEN 'object' THEN (
      SELECT coalesce(jsonb_object_agg(field.key, pg_temp.without_group_verdicts(field.value)), '{}')
      FROM jsonb_each(document) field
      WHERE field.key <> 'planned_groups'
        AND NOT (document ?& ARRAY['grouping', 'stopped_by'] AND field.key IN ('verdict', 'stopped_by')))
    WHEN 'array' THEN (
      SELECT coalesce(jsonb_agg(pg_temp.without_group_verdicts(item.value) ORDER BY item.place), '[]')
      FROM jsonb_array_elements(document) WITH ORDINALITY item(value, place))
    ELSE document
  END;
END $$;

UPDATE "ExperimentResults" SET
  request = pg_temp.without_group_verdicts(request),
  "countedAsFailures" = pg_temp.without_group_verdicts("countedAsFailures"),
  "leftOut" = pg_temp.without_group_verdicts("leftOut");
UPDATE "ScoreVersion" SET results = pg_temp.without_group_verdicts(results::jsonb)::json
  WHERE results IS NOT NULL;
ALTER TABLE "RevisedResults" DISABLE TRIGGER insert_only;
UPDATE "RevisedResults" SET results = pg_temp.without_group_verdicts(results::jsonb)::json;
ALTER TABLE "RevisedResults" ENABLE TRIGGER insert_only;
ALTER TABLE "ReportVersion" DISABLE TRIGGER insert_only;
UPDATE "ReportVersion" SET snapshot = pg_temp.without_group_verdicts(snapshot::jsonb)::json;
ALTER TABLE "ReportVersion" ENABLE TRIGGER insert_only;
DROP FUNCTION pg_temp.without_group_verdicts(jsonb);

COMMIT;
