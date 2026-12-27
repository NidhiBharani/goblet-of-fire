-- Two versions with the same content, a plan ready to start, and a run already in progress.
INSERT INTO "ConfigVersion" (id,"configId",number,note,"harnessBuildId","modelEntryId",settings,"contentHash")
SELECT '00000000-0000-7000-8000-000000000002',"configId",2,'Repeat',"harnessBuildId","modelEntryId",settings,"contentHash"
FROM "ConfigVersion" WHERE id='01a2b457-dc28-736c-b3ce-d30c7acc33bb';

INSERT INTO "Experiment" (id,"projectId","ownerId",name,plan)
SELECT '00000000-0000-7000-8000-000000000003',"projectId","createdById",'Saved earlier',
  jsonb_build_object(
    'baselineId','01a2b457-dc28-736c-b3ce-d30c7acc33bb',
    'compared', '[{"configVersionId":"00000000-0000-7000-8000-000000000002","label":"Repeat"}]'::jsonb,
    'hypothesis','A repeat gives the same result',
    'agentIds',jsonb_build_array(id),
    'tasks','[{"taskVersionId":"01a2b457-dc31-77af-8511-c37b040c9882","main":true}]'::jsonb,
    'trialsPerTask','{"main":1,"other":1}'::jsonb
  )
FROM "Agent" WHERE "projectId"='01a2b457-dc1c-74cb-a737-8173c0698069';

INSERT INTO "Experiment" (id,"projectId","ownerId",name,plan,state,"lockedAt","plannedComparisons",seed)
SELECT '00000000-0000-7000-8000-000000000004',"projectId","ownerId",'Started earlier',plan,'running',now(),1,20
FROM "Experiment" WHERE id='00000000-0000-7000-8000-000000000003';

INSERT INTO "Run" (id,"projectId",number,"experimentId","configVersionId")
SELECT uuidv7(),e."projectId",v.number,e.id,v.id
FROM "Experiment" e CROSS JOIN "ConfigVersion" v
WHERE e.id='00000000-0000-7000-8000-000000000004' AND v."configId"='01a2b457-dc27-7598-a16e-7282d61b563b';

INSERT INTO "Trial" (id,"projectId","runId","configVersionId","taskVersionId",place,index,"createdById")
SELECT uuidv7(),r."projectId",r.id,r."configVersionId",'01a2b457-dc31-77af-8511-c37b040c9882',r.number,1,e."ownerId"
FROM "Run" r JOIN "Experiment" e ON e.id=r."experimentId";
