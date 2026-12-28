-- Two saved choices for one config, including a now archived agent.
INSERT INTO "BehaviourProfile" (id, "projectId", name, "ownerId", "createdById")
SELECT '00000000-0000-7000-8000-000000000090', id, 'Saved instructions', "createdById", "createdById"
FROM "Project" WHERE id='01a2b457-dc1c-74cb-a737-8173c0698069';
INSERT INTO "BehaviourProfileVersion" (id, "profileId", number, note, instructions, "contentHash", "skillVersionIds")
VALUES ('00000000-0000-7000-8000-000000000091', '00000000-0000-7000-8000-000000000090', 1, 'First', 'Use USD', repeat('1',64), '{}'),
       ('00000000-0000-7000-8000-000000000092', '00000000-0000-7000-8000-000000000090', 2, 'Revised', 'Use EUR', repeat('2',64), '{}');
-- The current profile is already at version 2, but File analyst was published with version 1.
UPDATE "Agent" SET "profileId"='00000000-0000-7000-8000-000000000090'
WHERE "projectId"='01a2b457-dc1c-74cb-a737-8173c0698069' AND slug='file-analyst';
INSERT INTO "Agent" (id, "projectId", name, "ownerId", "createdById", "archivedAt")
SELECT '00000000-0000-7000-8000-000000000094', id, 'Retired analyst', "createdById", "createdById", '2026-12-21 08:00:00+00'
FROM "Project" WHERE id='01a2b457-dc1c-74cb-a737-8173c0698069';
INSERT INTO "ConfigVersion" (id, "configId", number, note, "harnessBuildId", "modelEntryId", settings, "contentHash")
SELECT '00000000-0000-7000-8000-000000000093', v."configId", 3, 'Locked choices', "harnessBuildId", "modelEntryId",
       settings || jsonb_build_object('profiles', jsonb_build_object('mode','each_agents_own', 'versions',
         jsonb_build_array(
           jsonb_build_object('agentId', a.id, 'profileVersionId','00000000-0000-7000-8000-000000000091'),
           jsonb_build_object('agentId','00000000-0000-7000-8000-000000000094', 'profileVersionId','00000000-0000-7000-8000-000000000092')
         ))), repeat('3',64)
FROM "ConfigVersion" v JOIN "Config" c ON c.id=v."configId" JOIN "Agent" a ON a."projectId"=c."projectId"
WHERE v.id='01a2b457-dc28-736c-b3ce-d30c7acc33bb' AND a.slug='file-analyst';

-- Same timestamp. Publication order comes from LiveConfig.id.
INSERT INTO "LiveConfig" ("agentId", "configVersionId", "changedById", "createdAt")
SELECT id, '00000000-0000-7000-8000-000000000002', "createdById", '2026-12-18 12:00:00+00'
FROM "Agent" WHERE "projectId"='01a2b457-dc1c-74cb-a737-8173c0698069' AND slug='file-analyst';
INSERT INTO "LiveConfig" ("agentId", "configVersionId", "changedById", "createdAt")
SELECT id, '00000000-0000-7000-8000-000000000093', "createdById", '2026-12-18 12:00:00+00'
FROM "Agent" WHERE "projectId"='01a2b457-dc1c-74cb-a737-8173c0698069' AND slug IN ('file-analyst','retired-analyst');
INSERT INTO "ApiLimits" ("agentId", "callsPerMinute", "dailySpendUsd")
SELECT id, 11, 0.75 FROM "Agent" WHERE "projectId"='01a2b457-dc1c-74cb-a737-8173c0698069' AND slug='file-analyst';

-- Only hashes minted by the test go into this database.
INSERT INTO "ApiKey" (id,"agentId",name,hash,details,"revokedAt")
SELECT k.id::uuid, a.id, k.name, k.hash, k.details, k.revoked::timestamptz FROM "Agent" a
JOIN (VALUES
 ('00000000-0000-7000-8000-000000000095', '01a2b457-dc1c-74cb-a737-8173c0698069', 'active', 'ACTIVE_KEY_HASH', true, NULL),
 ('00000000-0000-7000-8000-000000000096', '01a2b457-dc1c-74cb-a737-8173c0698069', 'revoked', 'REVOKED_KEY_HASH', false, '2026-12-20 08:00:00+00'),
 ('00000000-0000-7000-8000-000000000097', '01a2b457-dc42-71a3-928a-6a6ab528a39a', 'unpublished', 'UNPUBLISHED_KEY_HASH', false, NULL)
) AS k(id, project, name, hash, details, revoked) ON a."projectId"=k.project::uuid AND a.slug='file-analyst';

-- A private conversation and an application session share the allowance.
INSERT INTO "Chat" (id, "projectId", "agentId", "accountId", "keyId", session, "configVersionId", config, state, "updatedAt")
SELECT x.id::uuid, a."projectId", a.id, CASE WHEN x.key IS NULL THEN a."createdById" END,
       x.key::uuid, x.session, v.id, json_build_object(
         'name', c.name, 'version', v.number, 'slug', c.slug, 'harness', 'a-harness', 'model', 'deepseek-v4-pro',
         'modelEntryId', v."modelEntryId", 'harnessBuildId', v."harnessBuildId", 'settings', v.settings,
         'memory', 'off', 'profileVersionId', '00000000-0000-7000-8000-000000000091',
         'image', 'a-harness', 'familyId', v."modelEntryId", 'pairId', NULL
       ), 'ended', now()
FROM "ConfigVersion" v JOIN "Config" c ON c.id=v."configId" JOIN "Agent" a ON a."projectId"=c."projectId"
CROSS JOIN (VALUES
 ('00000000-0000-7000-8000-000000000098', NULL, NULL),
 ('00000000-0000-7000-8000-000000000099', '00000000-0000-7000-8000-000000000095', 'existing')
) x(id,key,session)
WHERE v.id='00000000-0000-7000-8000-000000000093' AND a.slug='file-analyst';
INSERT INTO "ChatSession" (id, "chatId", number)
SELECT uuidv7(), id, 1 FROM "Chat" WHERE id IN ('00000000-0000-7000-8000-000000000098','00000000-0000-7000-8000-000000000099');
INSERT INTO "ChatReply" (id, "sessionId", "agentId", number, text, answer, files, seconds)
SELECT uuidv7(), s.id, c."agentId", 1, 'Currency?', 'USD', '[{"path":"amount.txt","content":"USD"}]', 1
FROM "Chat" c JOIN "ChatSession" s ON s."chatId"=c.id
WHERE c.id IN ('00000000-0000-7000-8000-000000000098','00000000-0000-7000-8000-000000000099');
-- Chat reserved this replay turn yesterday, but the model call happened today.
-- The API trace predates event times and must fall back to its reply time.
UPDATE "ChatReply" SET "createdAt"=now() - interval '25 hours'
WHERE "sessionId" IN (SELECT id FROM "ChatSession" WHERE "chatId"='00000000-0000-7000-8000-000000000098');
INSERT INTO "ChatTraceEvent" ("replyId", position, event)
SELECT r.id, 1, CASE WHEN s."chatId"='00000000-0000-7000-8000-000000000098'
  THEN json_build_object('type','model_call','time',now()) ELSE '{"type":"model_call"}'::json END FROM "ChatReply" r JOIN "ChatSession" s ON s.id=r."sessionId"
WHERE s."chatId" IN ('00000000-0000-7000-8000-000000000098','00000000-0000-7000-8000-000000000099');
INSERT INTO "ChatModelCall" ("replyId",position,purpose,"modelAskedFor","costUsd","durationMs","rateLimitWaitMs",retries,ending)
SELECT r.id, 1, CASE WHEN c."keyId" IS NULL THEN 'chat' ELSE 'api' END, 'deepseek-v4-pro',
       CASE WHEN c."keyId" IS NULL THEN 0.25 ELSE 0.50 END, 1, 0, 0, 'answered'
FROM "Chat" c JOIN "ChatSession" s ON s."chatId"=c.id JOIN "ChatReply" r ON r."sessionId"=s.id
WHERE c.id IN ('00000000-0000-7000-8000-000000000098','00000000-0000-7000-8000-000000000099');

-- A damaged publication contains conflicting choices for the same address.
INSERT INTO "Agent" (id, "projectId", name, "ownerId", "createdById")
SELECT '00000000-0000-7000-8000-000000000120', id, 'Ambiguous', "createdById", "createdById"
FROM "Project" WHERE id='01a2b457-dc1c-74cb-a737-8173c0698069';
INSERT INTO "ConfigVersion" (id, "configId", number, note, "harnessBuildId", "modelEntryId", settings, "contentHash")
SELECT '00000000-0000-7000-8000-000000000121', "configId", 4, 'Conflicting choices', "harnessBuildId", "modelEntryId",
  jsonb_set(settings,'{profiles,versions}','[
    {"agentId":"00000000-0000-7000-8000-000000000120","profileVersionId":"00000000-0000-7000-8000-000000000091"},
    {"agentId":"00000000-0000-7000-8000-000000000120","profileVersionId":"00000000-0000-7000-8000-000000000092"}]'), repeat('4',64)
FROM "ConfigVersion" WHERE id='00000000-0000-7000-8000-000000000093';
INSERT INTO "LiveConfig" ("agentId", "configVersionId", "changedById")
SELECT id,'00000000-0000-7000-8000-000000000121',"createdById" FROM "Agent"
WHERE id='00000000-0000-7000-8000-000000000120';

-- An agent added after the config was saved had no entry in its mapping.
-- Its conversations hold the only record of the profile actually used.
INSERT INTO "Agent" (id,"projectId",name,"ownerId","createdById","profileId")
SELECT uuidv7(),"projectId",label,"ownerId","createdById",id FROM "BehaviourProfile"
CROSS JOIN (VALUES ('Recorded'),('Conflicting'),('Unrecorded'),('Explicit null'),('Before profiles')) x(label)
WHERE id='00000000-0000-7000-8000-000000000090';
INSERT INTO "LiveConfig" ("agentId","configVersionId","changedById")
SELECT id, CASE WHEN slug='before-profiles' THEN '01a2b457-dc28-736c-b3ce-d30c7acc33bb'::uuid
                ELSE '00000000-0000-7000-8000-000000000093'::uuid END, "createdById"
FROM "Agent" WHERE slug IN ('recorded','conflicting','unrecorded','explicit-null','before-profiles');
INSERT INTO "Chat" (id,"projectId","agentId","accountId","configVersionId",config,state,"createdAt","updatedAt")
SELECT uuidv7(),a."projectId",a.id,a."createdById",v.id,
       c.config::jsonb || jsonb_build_object('version',v.number,'settings',v.settings,'profileVersionId',x.choice),
       'ended','2026-11-12 12:00:00+00',now()
FROM "Agent" a JOIN "LiveConfig" l ON l."agentId"=a.id JOIN "ConfigVersion" v ON v.id=l."configVersionId"
JOIN (VALUES
  ('recorded','00000000-0000-7000-8000-000000000091'),
  ('conflicting','00000000-0000-7000-8000-000000000091'),
  ('conflicting',NULL),
  ('explicit-null',NULL),
  ('before-profiles','00000000-0000-7000-8000-000000000091')
) x(slug,choice) ON x.slug=a.slug
JOIN "Chat" c ON c.id='00000000-0000-7000-8000-000000000098';

-- Both an old mapping and a named publication used a profile that was also
-- saved under another harness. The later revision exceeds the build's seed limit.
DO $$
DECLARE
  source "ConfigVersion"%ROWTYPE;
  agent uuid := uuidv7();
  profile uuid := uuidv7();
  other_build uuid := uuidv7();
  seed uuid := uuidv7();
  profile_version uuid := '00000000-0000-7000-8000-000000000150';
  revision uuid := uuidv7();
  named uuid := '00000000-0000-7000-8000-000000000151';
  mapped uuid := uuidv7();
  oversized uuid := uuidv7();
BEGIN
  SELECT * INTO source FROM "ConfigVersion" WHERE id='01a2b457-dc28-736c-b3ce-d30c7acc33bb';
  INSERT INTO "HarnessBuild" (id,name,version,image) VALUES (other_build,'Another harness','1.0','old-image');
  INSERT INTO "BehaviourProfile" (id,"projectId",name,"ownerId","createdById")
  SELECT profile,"projectId",'Shared profile',"ownerId","createdById" FROM "Config" WHERE id=source."configId";
  INSERT INTO "Agent" (id,"projectId",name,"ownerId","createdById","profileId")
  SELECT agent,"projectId",'Shared analyst',"ownerId","createdById",id FROM "BehaviourProfile" WHERE id=profile;
  INSERT INTO "SeedMemory" (id,"projectId",name) SELECT seed,"projectId",'Large seed' FROM "Agent" WHERE id=agent;
  INSERT INTO "SeedMemoryVersion" (id,"seedMemoryId",number,note,"contentHash",text)
  VALUES (seed,seed,1,'Long',repeat('1',64),repeat('A',2500));
  INSERT INTO "BehaviourProfileVersion" (id,"profileId",number,note,instructions,"contentHash","skillVersionIds","seedMemoryVersionId")
  VALUES (profile_version,profile,1,'First','Use USD',repeat('1',64),'{}',NULL),
         (revision,profile,2,'With seed','Use USD',repeat('2',64),'{}',seed);
  INSERT INTO "ConfigVersion" (id,"configId",number,note,"harnessBuildId","modelEntryId",settings,"contentHash")
  SELECT x.id,source."configId",n,'Shared profile',build,source."modelEntryId",
         source.settings || jsonb_build_object('profiles',profiles), repeat(n::text,64)
  FROM (VALUES
    (uuidv7(),5,other_build,jsonb_build_object('mode','named','profileVersionId',profile_version)),
    (named,6,source."harnessBuildId",jsonb_build_object('mode','named','profileVersionId',profile_version)),
    (oversized,7,source."harnessBuildId",jsonb_build_object('mode','named','profileVersionId',revision)),
    (mapped,8,source."harnessBuildId",jsonb_build_object('mode','each_agents_own','versions',
      jsonb_build_array(jsonb_build_object('agentId',agent,'profileVersionId',profile_version))))
  ) x(id,n,build,profiles);
  INSERT INTO "LiveConfig" ("agentId","configVersionId","changedById")
  SELECT agent,version,"createdById" FROM "Agent" CROSS JOIN (VALUES (named,1),(oversized,2),(mapped,3)) x(version,n)
  WHERE id=agent ORDER BY n;
END $$;

-- Archiving had already denied this key access to its own files without
-- revoking it. This session predates the archive.
INSERT INTO "ApiKey" (id,"agentId",name,hash,details,"createdAt")
VALUES ('00000000-0000-7000-8000-000000000160','00000000-0000-7000-8000-000000000094',
        'Former access','ARCHIVED_KEY_HASH',true,'2026-12-18 12:00:00+00');
INSERT INTO "Chat" (id,"projectId","agentId","keyId",session,"configVersionId",config,state,"createdAt","updatedAt")
SELECT '00000000-0000-7000-8000-000000000161',"projectId",'00000000-0000-7000-8000-000000000094',
       '00000000-0000-7000-8000-000000000160',session,"configVersionId",
       jsonb_set(config::jsonb,'{profileVersionId}','"00000000-0000-7000-8000-000000000092"'),
       'ended','2026-12-19 12:00:00+00','2026-12-19 12:00:00+00'
FROM "Chat" WHERE id='00000000-0000-7000-8000-000000000099';
INSERT INTO "ChatSession" (id,"chatId",number)
VALUES ('00000000-0000-7000-8000-000000000162','00000000-0000-7000-8000-000000000161',1);
INSERT INTO "ChatReply" (id,"sessionId","agentId",number,text,answer,files,seconds,"createdAt")
VALUES (uuidv7(),'00000000-0000-7000-8000-000000000162','00000000-0000-7000-8000-000000000094',
        1,'Currency?','EUR','[{"path":"amount.txt","content":"EUR"}]',1,'2026-12-19 12:00:00+00');

-- A prior API request used the one slot allowed by a low-rate publication.
INSERT INTO "ApiLimits" ("agentId","callsPerMinute","dailySpendUsd")
SELECT id,1,10 FROM "Agent" WHERE slug='recorded';
INSERT INTO "ApiKey" (id,"agentId",name,hash,details)
SELECT '00000000-0000-7000-8000-000000000163',id,'Low rate','LOW_RATE_KEY_HASH',false
FROM "Agent" WHERE slug='recorded';
INSERT INTO "Chat" (id,"projectId","agentId","keyId",session,"configVersionId",config,state,"updatedAt")
SELECT '00000000-0000-7000-8000-000000000164',c."projectId",a.id,'00000000-0000-7000-8000-000000000163',
       'recent',c."configVersionId",c.config,'ended',now()
FROM "Agent" a JOIN "Chat" c ON c."agentId"=a.id WHERE a.slug='recorded';
INSERT INTO "ChatSession" (id,"chatId",number)
VALUES ('00000000-0000-7000-8000-000000000165','00000000-0000-7000-8000-000000000164',1);
INSERT INTO "ChatReply" (id,"sessionId","agentId",number,text,answer,seconds)
SELECT uuidv7(),'00000000-0000-7000-8000-000000000165',id,1,'Currency?','USD',1 FROM "Agent" WHERE slug='recorded';
INSERT INTO "ChatTraceEvent" ("replyId", position, event)
SELECT id,1,'{"type":"model_call"}' FROM "ChatReply" WHERE "sessionId"='00000000-0000-7000-8000-000000000165';
INSERT INTO "ChatModelCall" ("replyId",position,purpose,"modelAskedFor","durationMs","rateLimitWaitMs",retries,ending)
SELECT id,1,'api','deepseek-v4-pro',1,0,0,'answered' FROM "ChatReply" WHERE "sessionId"='00000000-0000-7000-8000-000000000165';
