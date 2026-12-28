-- Two tasks ran the same config with different saved profile versions.
DO $$
DECLARE
  source "Experiment"%ROWTYPE;
  retired uuid := '00000000-0000-7000-8000-000000000094';
  mapped uuid := '00000000-0000-7000-8000-000000000093';
  first_version uuid := '01a2b457-dc31-77af-8511-c37b040c9882';
  second_version uuid := '00000000-0000-7000-8000-000000000130';
  second_task uuid := gen_random_uuid();
  publication uuid := gen_random_uuid();
  locked uuid := '00000000-0000-7000-8000-000000000131';
  single_plan jsonb;
  both_plan jsonb;
BEGIN
  SELECT * INTO source FROM "Experiment" WHERE id='00000000-0000-7000-8000-000000000003';
  INSERT INTO "Task" (id,"projectId","agentId","createdById","ownerId",key,name,focus,measures,"reviewMode")
    VALUES (second_task,source."projectId",retired,source."ownerId",source."ownerId",'retired','Old total','Files','control','none');
  INSERT INTO "TaskVersion" (id,"taskId",number,note,question,"startingFiles",checks,
                             "allowedDomains","contentHash","authorId",sessions,source)
    SELECT second_version,second_task,1,note,question,"startingFiles",checks,
           "allowedDomains","contentHash","authorId",sessions,v.source
      FROM "TaskVersion" v WHERE v.id=first_version;
  INSERT INTO "TaskVersionState" ("versionId",state) VALUES (second_version,'not_reviewed');
  INSERT INTO "TaskSetVersion" (id,"setId",number,note,"taskVersionIds")
    VALUES (publication,source."projectId",2,'Both totals',ARRAY[first_version,second_version]);
  single_plan := source.plan || jsonb_build_object('baselineId',mapped,
    'execution','{"spendingCap":{"unit":"tokens","amount":1000000}}'::jsonb,
    'analysis','{"groupBy":"agent"}'::jsonb);
  both_plan := single_plan || jsonb_build_object('taskSetVersionId',publication,
    'agentIds',(single_plan->'agentIds') || jsonb_build_array(retired),
    'tasks',(single_plan->'tasks') || jsonb_build_array(jsonb_build_object('taskVersionId',second_version,'main',true)));
  INSERT INTO "Experiment" (id,"projectId","createdById","ownerId",name,plan) VALUES
    ('00000000-0000-7000-8000-000000000132',source."projectId",source."ownerId",source."ownerId",'Both profiles',both_plan),
    ('00000000-0000-7000-8000-000000000133',source."projectId",source."ownerId",source."ownerId",'One profile',single_plan);
  INSERT INTO "Experiment" (id,"projectId","createdById","ownerId",name,plan,state,"lockedAt","plannedComparisons",seed,"spendingCap")
    VALUES (locked,source."projectId",source."ownerId",source."ownerId",'Earlier comparison',both_plan,'running',now(),1,31,both_plan#>'{execution,spendingCap}');
  INSERT INTO "Run" (id,"projectId",number,"experimentId","configVersionId") VALUES
    (gen_random_uuid(),source."projectId",3,locked,mapped),
    (gen_random_uuid(),source."projectId",4,locked,'00000000-0000-7000-8000-000000000002');
  INSERT INTO "Trial" (id,"projectId","runId","configVersionId","taskVersionId","profileVersionId",place,index,"createdById")
    SELECT gen_random_uuid(),r."projectId",r.id,r."configVersionId",t.id,
      CASE WHEN r."configVersionId"=mapped THEN t.profile::uuid END,r.number-2+t.offset_place,1,source."ownerId"
    FROM "Run" r CROSS JOIN (VALUES (first_version,'00000000-0000-7000-8000-000000000091',0),
      (second_version,'00000000-0000-7000-8000-000000000092',2)) t(id,profile,offset_place)
    WHERE r."experimentId"=locked;
END $$;
