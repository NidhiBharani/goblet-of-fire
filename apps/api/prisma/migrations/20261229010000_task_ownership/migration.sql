BEGIN;

-- The original join_task_set trigger always appended to Project tasks. Rebuild
-- the ordered lists from their old positions before enabling it for new writes.
DO $$
DECLARE
  conflict record;
BEGIN
  IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='"Task"'::regclass
             AND attname='taskSetId' AND attnotnull) THEN
    RETURN;
  END IF;

  ALTER TABLE "Task" ADD COLUMN "taskSetId" uuid;
  ALTER TABLE "TaskSet" ADD UNIQUE (id,"projectId");
  ALTER TABLE "Task" DROP CONSTRAINT "Task_projectId_key_key",
    ADD UNIQUE ("taskSetId",key),
    ADD FOREIGN KEY ("taskSetId","projectId") REFERENCES "TaskSet"(id,"projectId")
        ON DELETE RESTRICT ON UPDATE CASCADE;
  ALTER TABLE "Task" DISABLE TRIGGER join_task_set;

  -- Project tasks has the project's id. Prefer it when present, then the
  -- lowest set id, independent of the order PostgreSQL happens to read rows.
  CREATE TEMP TABLE task_members ON COMMIT DROP AS
    SELECT s.id AS set_id, s."projectId" AS project_id, m.task_id, m.position,
           CASE WHEN row_number() OVER (
             PARTITION BY m.task_id ORDER BY s.id <> s."projectId", s.id
           ) = 1 THEN m.task_id ELSE gen_random_uuid() END AS owned_id
    FROM "TaskSet" s
    CROSS JOIN LATERAL unnest(s."taskIds") WITH ORDINALITY AS m(task_id, position);

  SELECT m.set_id, m.task_id INTO conflict
    FROM task_members m LEFT JOIN "Task" t ON t.id=m.task_id AND t."projectId"=m.project_id
    GROUP BY m.set_id,m.task_id HAVING count(t.id) <> 1 LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Task set % contains a missing, foreign or repeated task %. Resolve membership before upgrading.',
      conflict.set_id, conflict.task_id;
  END IF;

  -- Place unassigned tasks after the existing members, including archived
  -- tasks and private drafts. Their relative order follows the old task list.
  INSERT INTO task_members (set_id,project_id,task_id,position,owned_id)
    SELECT t."projectId",t."projectId",t.id,cardinality(s."taskIds") +
           row_number() OVER (PARTITION BY t."projectId" ORDER BY t."createdAt",t.id),t.id
      FROM "Task" t JOIN "TaskSet" s ON s.id=t."projectId" AND s."projectId"=t."projectId"
      WHERE NOT EXISTS (SELECT FROM task_members m WHERE m.task_id=t.id);

  UPDATE "Task" t SET "taskSetId"=m.set_id FROM task_members m WHERE m.owned_id=t.id;

  INSERT INTO "Task" (id,"taskSetId","projectId",key,name,"agentId",focus,measures,
                      "reviewMode","createdById","createdAt","ownerId","archivedAt","archivedById")
    SELECT m.owned_id,m.set_id,t."projectId",t.key,t.name,t."agentId",t.focus,t.measures,
           t."reviewMode",t."createdById",t."createdAt",t."ownerId",t."archivedAt",t."archivedById"
      FROM task_members m JOIN "Task" t ON t.id=m.task_id WHERE m.owned_id <> m.task_id;

  -- Recreate the content and local version lineage only. Approvals, trials,
  -- private edits and published version ids stay attached to the original.
  CREATE TEMP TABLE copied_versions ON COMMIT DROP AS
    SELECT m.owned_id, v.id AS old_id, gen_random_uuid() AS new_id
      FROM task_members m JOIN "TaskVersion" v ON v."taskId"=m.task_id
      WHERE m.owned_id <> m.task_id;
  INSERT INTO "TaskVersion" (id,"taskId",number,note,question,"startingFiles",checks,
    "networkPolicy","allowedDomains","contentHash","createdAt","authorId",source,sessions,
    limits,reasoning,answer,criteria,"passMark",scoring,"partHashes","savedById","startedFromId")
    SELECT c.new_id,c.owned_id,v.number,v.note,v.question,v."startingFiles",v.checks,
      v."networkPolicy",v."allowedDomains",v."contentHash",v."createdAt",v."authorId",v.source,
      v.sessions,v.limits,v.reasoning,v.answer,v.criteria,v."passMark",v.scoring,v."partHashes",
      v."savedById",base.new_id
    FROM copied_versions c JOIN "TaskVersion" v ON v.id=c.old_id
    LEFT JOIN copied_versions base ON base.owned_id=c.owned_id AND base.old_id=v."startedFromId";
  INSERT INTO "TaskVersionState" ("versionId") SELECT new_id FROM copied_versions;

  -- A never-saved task has no other content. Keep each draft private to
  -- its own author, with a fresh id so editing it cannot touch the original.
  INSERT INTO "TaskDraft" ("taskId","accountId",content,source)
    SELECT m.owned_id,d."accountId",d.content,d.source FROM task_members m
    JOIN "TaskDraft" d ON d."taskId"=m.task_id
    WHERE m.owned_id <> m.task_id
      AND NOT EXISTS (SELECT FROM copied_versions v WHERE v.owned_id=m.owned_id);

  UPDATE "TaskSet" s SET "taskIds"=ordered.ids
    FROM (SELECT set_id, array_agg(owned_id ORDER BY position) AS ids
          FROM task_members GROUP BY set_id) ordered
    WHERE s.id=ordered.set_id;

  ALTER TABLE "Task" ALTER COLUMN "taskSetId" SET NOT NULL;
  ALTER TABLE "Task" ENABLE TRIGGER join_task_set;
END $$;

-- During rollout an older API process may still omit the owning set.
CREATE OR REPLACE FUNCTION default_task_set() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."taskSetId" := NEW."projectId";
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER default_task_set BEFORE INSERT ON "Task"
  FOR EACH ROW WHEN (NEW."taskSetId" IS NULL) EXECUTE FUNCTION default_task_set();

CREATE OR REPLACE FUNCTION join_task_set() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "TaskSet" SET "taskIds"=array_append("taskIds",NEW.id) WHERE id=NEW."taskSetId";
  RETURN NEW;
END $$;

COMMIT;
