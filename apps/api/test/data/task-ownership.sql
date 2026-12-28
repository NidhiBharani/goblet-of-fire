-- Two editable lists share an approved task. Published membership predates the split.
DO $$
DECLARE
  project uuid := '00000000-0000-7000-8000-000000000901';
  author uuid := '01a2b457-dbed-70ef-a79e-3ff90bc78c11';
  agent uuid := gen_random_uuid();
  shared uuid := '00000000-0000-7000-8000-000000000902';
  first_task uuid := '00000000-0000-7000-8000-000000000903';
  other_set uuid := '00000000-0000-7000-8000-000000000904';
  orphan uuid := '00000000-0000-7000-8000-000000000906';
  published uuid := '00000000-0000-7000-8000-000000000905';
BEGIN
  INSERT INTO "Project" (id,name,"createdById") VALUES (project,'Ordering',author);
  INSERT INTO "Agent" (id,name,"projectId","createdById","ownerId")
    VALUES (agent,'File analyst',project,author,author);
  INSERT INTO "Task" (id,"projectId","agentId","createdById","ownerId",key,name,focus,measures,"reviewMode")
    VALUES (shared,project,agent,author,author,'shared','Shared','Files','skill','human_only'),
           (orphan,project,agent,author,author,'orphan','Orphan','Files','skill','none'),
           (first_task,project,agent,author,author,'first','First','Files','skill','human_only');
  UPDATE "Task" SET "archivedAt"=now(), "archivedById"=author WHERE id=orphan;
  INSERT INTO "TaskVersion" (id,"taskId",number,note,question,"startingFiles",checks,
                             "allowedDomains","contentHash","authorId",sessions,source)
    SELECT published,shared,1,note,question,"startingFiles",checks,
           "allowedDomains","contentHash",author,sessions,source
      FROM "TaskVersion" WHERE id='01a2b457-dc31-77af-8511-c37b040c9882';
  INSERT INTO "TaskVersionState" ("versionId",state,review)
    VALUES (published,'accepted','{"state":"accepted","mode":"human_only","label":"Approved","dismissed":[]}');
  INSERT INTO "TaskDraft" ("taskId","accountId","basedOnVersionId",content,source)
    VALUES (shared,author,published,'{"reasoning":"Private notes"}','written'),
           (orphan,author,NULL,'{"reasoning":"Not yet ready"}','written'),
           (first_task,author,NULL,'{"reasoning":"First draft"}','written');
  UPDATE "TaskSet" SET "taskIds"=ARRAY[shared] WHERE id=project;
  INSERT INTO "TaskSet" (id,"projectId",name,"taskIds") VALUES (other_set,project,'Other',ARRAY[first_task,shared]);
  INSERT INTO "TaskSet" (id,"projectId",name,"taskIds")
    VALUES ('00000000-0000-7000-8000-000000000907',project,'Second draft set',ARRAY[first_task]);
  INSERT INTO "TaskSetVersion" (id,"setId",number,note,"taskVersionIds")
    VALUES (gen_random_uuid(),other_set,1,'Approved',ARRAY[published]);
END $$;
