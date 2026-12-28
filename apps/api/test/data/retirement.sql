INSERT INTO "CustomRole" (id,name,grants) VALUES
('00000000-0000-7000-8000-000000000151','Observer','{"project.view":"yes","agent.view":"yes","agent.edit":"yes","item.archive":"own"}'),
('00000000-0000-7000-8000-000000000152','Former editor','{"project.view":"yes","agent.edit":"yes","config.view":"yes"}');

-- Only the unpublished integration references this profile.
INSERT INTO "BehaviourProfile" (id, "projectId", name, "ownerId", "createdById")
SELECT '00000000-0000-7000-8000-000000000153', id, 'Private instructions', "createdById", "createdById"
FROM "Project" WHERE id='01a2b457-dc42-71a3-928a-6a6ab528a39a';
INSERT INTO "BehaviourProfileVersion" (id, "profileId", number, note, instructions, "contentHash", "skillVersionIds")
VALUES (uuidv7(), '00000000-0000-7000-8000-000000000153', 1, 'Draft', 'Keep sessions separate', repeat('7',64), '{}');
UPDATE "Agent" SET "profileId"='00000000-0000-7000-8000-000000000153'
WHERE "projectId"='01a2b457-dc42-71a3-928a-6a6ab528a39a' AND slug='file-analyst';
