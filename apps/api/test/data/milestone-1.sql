-- What setup of milestone 1 (commit b00e2fd) wrote on a first start, and then for a second project.
-- Taken with pg_dump, without the admin's one-time link. The harness's name is changed, as only its folder names it.
INSERT INTO public."Account" (id, email, name, admin, "passwordHash", "passwordVersion", "createdAt") VALUES ('01a2b457-dbed-70ef-a79e-3ff90bc78c11', 'mara@shop.example', 'Mara', true, NULL, 0, '2026-12-26 21:53:06.541+00');
INSERT INTO public."Project" (id, name, "createdById", "createdAt") VALUES ('01a2b457-dc1c-74cb-a737-8173c0698069', 'Sample project', '01a2b457-dbed-70ef-a79e-3ff90bc78c11', '2026-12-26 21:53:06.588+00');
INSERT INTO public."Project" (id, name, "createdById", "createdAt") VALUES ('01a2b457-dc42-71a3-928a-6a6ab528a39a', 'Other project', '01a2b457-dbed-70ef-a79e-3ff90bc78c11', '2026-12-26 21:53:06.627+00');
INSERT INTO public."Config" (id, "projectId", name, "createdById", "createdAt") VALUES ('01a2b457-dc27-7598-a16e-7282d61b563b', '01a2b457-dc1c-74cb-a737-8173c0698069', 'House config', '01a2b457-dbed-70ef-a79e-3ff90bc78c11', '2026-12-26 21:53:06.599+00');
INSERT INTO public."Config" (id, "projectId", name, "createdById", "createdAt") VALUES ('01a2b457-dc47-73ba-bcfa-5214f00d9d2e', '01a2b457-dc42-71a3-928a-6a6ab528a39a', 'House config', '01a2b457-dbed-70ef-a79e-3ff90bc78c11', '2026-12-26 21:53:06.631+00');
INSERT INTO public."HarnessBuild" (id, name, version, image, "createdAt") VALUES ('01a2b457-dc14-7498-ad95-88a79adcb16b', 'a-harness', '1.11.0', 'goblet-runner-a-harness', '2026-12-26 21:53:06.58+00');
INSERT INTO public."ModelEntry" (id, name, "createdAt") VALUES ('01a2b457-dc19-73ff-9c91-a868b8956b55', 'deepseek-v4-pro', '2026-12-26 21:53:06.585+00');
INSERT INTO public."ConfigVersion" (id, "configId", number, note, "harnessBuildId", "modelEntryId", settings, "contentHash", "createdAt") VALUES ('01a2b457-dc28-736c-b3ce-d30c7acc33bb', '01a2b457-dc27-7598-a16e-7282d61b563b', 1, 'Made by setup', '01a2b457-dc14-7498-ad95-88a79adcb16b', '01a2b457-dc19-73ff-9c91-a868b8956b55', '{"stepBudget": 30, "temperature": null, "tokenBudget": 200000, "thinkingEffort": null, "maxOutputTokens": null}', '6d0198621794190f56887a3584b27be4ee81d236ba4bc8d096b60a5f9bbe8ff9', '2026-12-26 21:53:06.599+00');
INSERT INTO public."ConfigVersion" (id, "configId", number, note, "harnessBuildId", "modelEntryId", settings, "contentHash", "createdAt") VALUES ('01a2b457-dc47-73ba-bcfa-564db5464372', '01a2b457-dc47-73ba-bcfa-5214f00d9d2e', 1, 'Made by setup', '01a2b457-dc14-7498-ad95-88a79adcb16b', '01a2b457-dc19-73ff-9c91-a868b8956b55', '{"stepBudget": 30, "temperature": null, "tokenBudget": 200000, "thinkingEffort": null, "maxOutputTokens": null}', '6d0198621794190f56887a3584b27be4ee81d236ba4bc8d096b60a5f9bbe8ff9', '2026-12-26 21:53:06.631+00');
INSERT INTO public."Task" (id, "projectId", name, "createdById", "createdAt") VALUES ('01a2b457-dc2f-726e-bb31-f0986356b1e5', '01a2b457-dc1c-74cb-a737-8173c0698069', 'Order total', '01a2b457-dbed-70ef-a79e-3ff90bc78c11', '2026-12-26 21:53:06.607+00');
INSERT INTO public."Task" (id, "projectId", name, "createdById", "createdAt") VALUES ('01a2b457-dc4c-7587-85ed-b00351d8cd63', '01a2b457-dc42-71a3-928a-6a6ab528a39a', 'Order total', '01a2b457-dbed-70ef-a79e-3ff90bc78c11', '2026-12-26 21:53:06.636+00');
INSERT INTO public."TaskVersion" (id, "taskId", number, note, question, "startingFiles", checks, "networkPolicy", "allowedDomains", "contentHash", "createdAt") VALUES ('01a2b457-dc31-77af-8511-c37b040c9882', '01a2b457-dc2f-726e-bb31-f0986356b1e5', 1, 'Made by setup', 'orders.csv lists the orders of one day. Reply with the total of its amount column.', '[{"path": "orders.csv", "content": "order,amount\n2201,12\n2202,9\n2203,21\n"}]', '[{"name": "Total stated", "type": "final_answer_matches", "pattern": "\\b42\\b"}]', 'no_internet', '{}', '9e526c6077441f9a6c1e26ced16b9357f488613a25316c79b0e1c66b2facf579', '2026-12-26 21:53:06.607+00');
INSERT INTO public."TaskVersion" (id, "taskId", number, note, question, "startingFiles", checks, "networkPolicy", "allowedDomains", "contentHash", "createdAt") VALUES ('01a2b457-dc4c-7587-85ed-b73c5111f0e2', '01a2b457-dc4c-7587-85ed-b00351d8cd63', 1, 'Made by setup', 'orders.csv lists the orders of one day. Reply with the total of its amount column.', '[{"path": "orders.csv", "content": "order,amount\n2201,12\n2202,9\n2203,21\n"}]', '[{"name": "Total stated", "type": "final_answer_matches", "pattern": "\\b42\\b"}]', 'no_internet', '{}', '9e526c6077441f9a6c1e26ced16b9357f488613a25316c79b0e1c66b2facf579', '2026-12-26 21:53:06.636+00');

-- A result with check evidence that must remain readable after upgrading.
INSERT INTO "Trial" (id,"projectId","configVersionId","taskVersionId",index,state,"createdById")
SELECT '00000000-0000-4000-8000-000000000074',c."projectId",v.id,'01a2b457-dc31-77af-8511-c37b040c9882',1,'graded',c."createdById"
FROM "Config" c JOIN "ConfigVersion" v ON v."configId"=c.id WHERE c."projectId"='01a2b457-dc1c-74cb-a737-8173c0698069';
INSERT INTO "Attempt" (id,"trialId",number,state,ending)
VALUES (gen_random_uuid(),'00000000-0000-4000-8000-000000000074',1,'graded','passed');
INSERT INTO "CheckResult" VALUES ('00000000-0000-4000-8000-000000000074',1,
'{"name":"Total stated","looked_at":"The final answer","expected":"42","found":"42","outcome":"passed","message":"Matches."}');

INSERT INTO "Trial" (id,"projectId","configVersionId","taskVersionId",index,state,"createdById")
SELECT '00000000-0000-4000-8000-000000000075',"projectId","configVersionId","taskVersionId",2,'fault',"createdById"
FROM "Trial" WHERE id='00000000-0000-4000-8000-000000000074';
INSERT INTO "Attempt" (id,"trialId",number,state,ending)
VALUES (gen_random_uuid(),'00000000-0000-4000-8000-000000000075',1,'fault','failed_harness_crash');
