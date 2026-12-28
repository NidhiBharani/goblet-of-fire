-- A trial or deployment snapshot has no separate owner-facing lifecycle.
CREATE OR REPLACE VIEW platform_item_without_task_sets AS
 SELECT 'experiment'::text kind,id,name,"ownerId","projectId","archivedAt","archivedById" FROM "Experiment"
 UNION ALL SELECT 'config',id,name,"ownerId","projectId","archivedAt","archivedById" FROM "Config" c
 WHERE NOT EXISTS (SELECT FROM "ConfigVersion" v WHERE v."configId"=c.id AND v."modelConfigVersionId" IS NOT NULL)
 UNION ALL SELECT 'profile',id,name,"ownerId","projectId","archivedAt","archivedById" FROM "BehaviourProfile"
 UNION ALL SELECT 'task',id,name,"ownerId","projectId","archivedAt","archivedById" FROM "Task";
