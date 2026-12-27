-- Before lock there are no Run rows. The plan holds the only references (ADR-0013).
ALTER FUNCTION item_dependents(text, uuid) RENAME TO item_dependents_without_drafts;

CREATE FUNCTION item_dependents(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
LANGUAGE sql STABLE AS $$
  SELECT * FROM item_dependents_without_drafts(k, item)
  UNION ALL
  SELECT 'experiment', e.id, e.name FROM "Experiment" e
  WHERE k = 'config' AND e.state = 'draft' AND EXISTS (
    SELECT FROM "ConfigVersion" v
    WHERE v."configId" = item AND (
      e.plan->>'baselineId' = v.id::text OR
      e.plan->'compared' @> jsonb_build_array(jsonb_build_object('configVersionId', v.id))
    )
  )
$$;
