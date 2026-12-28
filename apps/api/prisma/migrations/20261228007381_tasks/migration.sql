BEGIN;
ALTER TABLE "Task" ADD "key" text, ADD "reviewMode" text NOT NULL DEFAULT 'none';
UPDATE "Task" t SET "key"='TASK-'||n FROM
 (SELECT id,row_number() OVER (PARTITION BY "projectId" ORDER BY "createdAt",id) n FROM "Task") r
 WHERE r.id=t.id;
ALTER TABLE "Task" ALTER "key" SET NOT NULL, ALTER "reviewMode" SET DEFAULT 'ai_and_human',
 ADD UNIQUE ("projectId","key");

ALTER TABLE "TaskVersion" DISABLE TRIGGER insert_only;
ALTER TABLE "TaskVersion" ADD "authorId" uuid REFERENCES "Account", ADD source text NOT NULL DEFAULT 'written',
 ADD sessions jsonb, ADD limits jsonb NOT NULL DEFAULT '{"steps":null,"minutes":null,"memoryGb":null}',
 ADD reasoning text NOT NULL DEFAULT '', ADD answer jsonb NOT NULL DEFAULT '{"finalAnswer":null,"files":[],"removedFiles":[],"goodReplies":[],"badReplies":[]}',
 ADD criteria jsonb NOT NULL DEFAULT '[]', ADD "passMark" double precision NOT NULL DEFAULT 80,
 ADD scoring jsonb NOT NULL DEFAULT '{"rule":"all_must_pass"}', ADD "partHashes" jsonb NOT NULL DEFAULT '{}';
UPDATE "TaskVersion" v SET "authorId"=t."createdById", sessions=jsonb_build_array(jsonb_build_object('prompt',question))
 FROM "Task" t WHERE t.id=v."taskId";
ALTER TABLE "TaskVersion" ALTER "authorId" SET NOT NULL, ALTER sessions SET NOT NULL;
ALTER TABLE "TaskVersion" ENABLE TRIGGER insert_only;

CREATE TABLE "TaskDraft" ("taskId" uuid REFERENCES "Task", "accountId" uuid REFERENCES "Account",
 "basedOnVersionId" uuid REFERENCES "TaskVersion", content jsonb NOT NULL, source text NOT NULL,
 PRIMARY KEY ("taskId","accountId"));
CREATE TABLE "TaskVersionState" ("versionId" uuid PRIMARY KEY REFERENCES "TaskVersion", state text NOT NULL DEFAULT 'draft');
INSERT INTO "TaskVersionState" SELECT id, CASE WHEN row_number() OVER (PARTITION BY "taskId" ORDER BY number DESC)=1
 THEN 'not_reviewed' ELSE 'replaced' END FROM "TaskVersion";
CREATE TABLE "TaskValidation" ("versionId" uuid PRIMARY KEY REFERENCES "TaskVersion", state text NOT NULL DEFAULT 'waiting',
 checks json NOT NULL DEFAULT '[]');

CREATE TABLE "TaskSet" (id uuid PRIMARY KEY, "projectId" uuid NOT NULL REFERENCES "Project", name text NOT NULL,
 "taskIds" uuid[] NOT NULL DEFAULT '{}', UNIQUE ("projectId",name));
CREATE TABLE "TaskSetVersion" (id uuid PRIMARY KEY, "setId" uuid NOT NULL REFERENCES "TaskSet", number integer NOT NULL,
 note text NOT NULL, "taskVersionIds" uuid[] NOT NULL, "incompleteReviewIds" uuid[] NOT NULL DEFAULT '{}',
 "createdAt" timestamptz(3) NOT NULL DEFAULT now(), UNIQUE ("setId",number));
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "TaskSetVersion" FOR EACH ROW EXECUTE FUNCTION refuse_change();
-- The default set shares the project's id.
CREATE FUNCTION first_task_set() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO "TaskSet" VALUES (NEW.id, NEW.id, 'Project tasks', '{}');
 RETURN NEW;
END $$;
CREATE TRIGGER first_task_set AFTER INSERT ON "Project" FOR EACH ROW EXECUTE FUNCTION first_task_set();
CREATE FUNCTION join_task_set() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "TaskSet" SET "taskIds"=array_append("taskIds",NEW.id) WHERE id=NEW."projectId";
 RETURN NEW;
END $$;
CREATE TRIGGER join_task_set AFTER INSERT ON "Task" FOR EACH ROW EXECUTE FUNCTION join_task_set();
INSERT INTO "TaskSet" SELECT p.id,p.id,'Project tasks',ARRAY(SELECT id FROM "Task" WHERE "projectId"=p.id ORDER BY id) FROM "Project" p;
INSERT INTO "TaskSetVersion" (id,"setId",number,note,"taskVersionIds")
 SELECT gen_random_uuid(),t."projectId",1,'Existing tasks',array_agg(v.id ORDER BY t.id)
 FROM "Task" t JOIN "TaskVersion" v ON t.id=v."taskId" JOIN "TaskVersionState" s ON v.id=s."versionId"
 WHERE s.state='not_reviewed' GROUP BY t."projectId";
UPDATE "Experiment" e SET plan=plan||jsonb_build_object('taskSetVersionId',v.id) FROM "TaskSetVersion" v WHERE e."projectId"=v."setId";

CREATE TABLE "TrialScore" ("trialId" uuid REFERENCES "Trial", number integer, "taskVersionId" uuid NOT NULL REFERENCES "TaskVersion",
 ending "TrialResult" NOT NULL, reason text, grade json, PRIMARY KEY ("trialId",number));
INSERT INTO "TrialScore"
 SELECT t.id,1,t."taskVersionId",a.ending,a.reason,
 (SELECT json_build_object('checks',json_agg(c.result ORDER BY c.position)) FROM "CheckResult" c WHERE c."trialId"=t.id HAVING count(*)>0)
 FROM "Trial" t JOIN LATERAL (SELECT * FROM "Attempt" WHERE "trialId"=t.id ORDER BY number DESC LIMIT 1) a ON true
 WHERE a.ending IS NOT NULL AND t.state NOT IN ('queued','running','planned') AND NOT (a.ending='failed_out_of_budget' AND a.state IN ('completed','timed_out'));
DROP TABLE "CheckResult";
COMMIT;
