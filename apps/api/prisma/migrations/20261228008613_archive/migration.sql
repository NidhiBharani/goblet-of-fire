DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['Experiment','Agent','Config','Task','BehaviourProfile'] LOOP
   EXECUTE format('ALTER TABLE %I ADD COLUMN "archivedAt" timestamptz(3), ADD COLUMN "archivedById" uuid REFERENCES "Account"', t);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'DELETE' AND current_setting('goblet.delete_item', true) = 'on'
    AND TG_TABLE_NAME IN ('ConfigVersion','TaskVersion','BehaviourProfileVersion','Diagnosis','RevisedResults','FailureLabel','PlatformModelCall')
 THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'A row of "%" is never changed or deleted. Add a new one.', TG_TABLE_NAME;
END $$;

CREATE VIEW platform_item AS
 SELECT 'experiment'::text kind,id,name,"ownerId","projectId","archivedAt","archivedById" FROM "Experiment"
 UNION ALL SELECT 'agent',id,name,"ownerId","projectId","archivedAt","archivedById" FROM "Agent"
 UNION ALL SELECT 'config',id,name,"ownerId","projectId","archivedAt","archivedById" FROM "Config"
 UNION ALL SELECT 'profile',id,name,"ownerId","projectId","archivedAt","archivedById" FROM "BehaviourProfile"
 UNION ALL SELECT 'task',id,name,"ownerId","projectId","archivedAt","archivedById" FROM "Task";

ALTER TABLE "AddedReply" ADD FOREIGN KEY ("trialId") REFERENCES "Trial"(id);

CREATE FUNCTION item_dependents(k text, item uuid) RETURNS TABLE(kind text,id uuid,name text)
-- Chat tables are installed later on a fresh database. Resolve the query at first use.
LANGUAGE plpgsql STABLE AS $$
#variable_conflict use_column
BEGIN
 RETURN QUERY
 WITH members AS (
   SELECT t.id FROM "Trial" t JOIN "Run" r ON r.id=t."runId" WHERE k='experiment' AND r."experimentId"=item
 ), evidence AS (
   SELECT m.id FROM members m
   UNION ALL SELECT t.id FROM "Trial" t JOIN "CrossCheck" c ON c.id=t."crossCheckId"
   WHERE c."trialId" IN (SELECT * FROM members)
 ), profiles AS (SELECT v.id FROM "BehaviourProfileVersion" v WHERE k='profile' AND v."profileId"=item),
 configs AS (SELECT c.id FROM "ConfigVersion" c WHERE k='config' AND c."configId"=item),
 tasks AS (SELECT v.id FROM "TaskVersion" v JOIN "Task" t ON t.id=v."taskId"
           WHERE (k='task' AND t.id=item) OR (k='agent' AND t."agentId"=item)),
 trials AS (
   SELECT t.id,t."runId" FROM "Trial" t WHERE t."configVersionId" IN (SELECT * FROM configs)
   OR t."taskVersionId" IN (SELECT * FROM tasks) OR t."profileVersionId" IN (SELECT * FROM profiles)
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
 UNION ALL SELECT 'chat',c.id,'Chat '||c.id FROM "Chat" c WHERE (k='agent' AND c."agentId"=item)
 OR c."configVersionId" IN (SELECT * FROM configs) OR c.config->>'profileVersionId' IN (SELECT p.id::text FROM profiles p)
 UNION ALL SELECT 'live_config',l."configVersionId",a.name FROM "LiveConfig" l JOIN "Agent" a ON a.id=l."agentId"
 JOIN "ConfigVersion" v ON v.id=l."configVersionId"
 WHERE (k='agent' AND a.id=item) OR v.id IN (SELECT * FROM configs) OR (k='profile' AND (a."profileId"=item OR EXISTS (SELECT FROM profiles p WHERE v.settings::text LIKE '%'||p.id::text||'%')))
 UNION ALL SELECT 'task',t.id,t.name FROM "Task" t WHERE k='agent' AND t."agentId"=item
 UNION ALL SELECT 'config',c.id,c.name FROM "Config" c JOIN "ConfigVersion" v ON v."configId"=c.id
 WHERE k='config' AND c.id<>item AND v."startedFromId" IN (SELECT * FROM configs);
END $$;
