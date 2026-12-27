-- Published membership is an immutable array of version ids, without a foreign key.
-- Use the same dependency check for the unused list and the delete refusal.
ALTER FUNCTION item_dependents(text, uuid) RENAME TO item_dependents_without_sets;

CREATE FUNCTION item_dependents(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
LANGUAGE sql STABLE AS $$
  SELECT * FROM item_dependents_without_sets(k, item)
  UNION ALL
  SELECT 'task_set', v.id, s.name || ' version ' || v.number
  FROM "TaskSetVersion" v JOIN "TaskSet" s ON s.id = v."setId"
  WHERE k = 'task' AND EXISTS (
    SELECT FROM "TaskVersion" t
    WHERE t."taskId" = item AND t.id = ANY(v."taskVersionIds")
  )
$$;
