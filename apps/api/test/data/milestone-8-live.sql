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
SELECT '00000000-0000-7000-8000-000000000094', id, 'Retired analyst', "createdById", "createdById", now()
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
INSERT INTO "ChatTraceEvent" ("replyId", position, event)
SELECT r.id, 1, '{"type":"model_call"}' FROM "ChatReply" r JOIN "ChatSession" s ON s.id=r."sessionId"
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
