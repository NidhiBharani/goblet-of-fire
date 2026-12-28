BEGIN;

-- DDL and backfill commit together. A retry can rerun the backfill against
-- exactly the same identities without replacing a subsequent selection.
DO $$
BEGIN
  IF to_regclass('"Deployment"') IS NOT NULL THEN RETURN; END IF;

  CREATE TYPE "DeploymentChannel" AS ENUM ('chat', 'api');

  ALTER TABLE "ApiKey" ADD COLUMN     "deploymentId" UUID,
  ALTER COLUMN "agentId" DROP NOT NULL;

  ALTER TABLE "Chat" ADD COLUMN     "deploymentId" UUID,
  ALTER COLUMN "agentId" DROP NOT NULL;

  ALTER TABLE "ChatReply" ALTER COLUMN "agentId" DROP NOT NULL;

  CREATE TABLE "Deployment" (
      "id" UUID NOT NULL,
      "projectId" UUID NOT NULL,
      "name" TEXT NOT NULL,
      "slug" TEXT NOT NULL,
      "channel" "DeploymentChannel" NOT NULL,
      "configVersionId" UUID,
      "enabled" BOOLEAN NOT NULL DEFAULT false,
      "callsPerMinute" INTEGER NOT NULL DEFAULT 20,
      "dailySpendUsd" DECIMAL(65,30) NOT NULL DEFAULT 2,
      "legacyAgentId" UUID,

      CONSTRAINT "Deployment_pkey" PRIMARY KEY ("id")
  );

  CREATE TABLE "DeploymentChange" (
      "id" SERIAL NOT NULL,
      "deploymentId" UUID NOT NULL,
      "configVersionId" UUID NOT NULL,
      "changedById" UUID NOT NULL,
      "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "legacyLiveConfigId" INTEGER,

      CONSTRAINT "DeploymentChange_pkey" PRIMARY KEY ("id")
  );

  CREATE UNIQUE INDEX "Deployment_projectId_channel_slug_key" ON "Deployment"("projectId", "channel", "slug");

  CREATE UNIQUE INDEX "Deployment_projectId_channel_name_key" ON "Deployment"("projectId", "channel", "name");

  CREATE UNIQUE INDEX "Deployment_legacyAgentId_channel_key" ON "Deployment"("legacyAgentId", "channel");

  CREATE INDEX "DeploymentChange_deploymentId_id_idx" ON "DeploymentChange"("deploymentId", "id");

  CREATE UNIQUE INDEX "DeploymentChange_deploymentId_legacyLiveConfigId_key" ON "DeploymentChange"("deploymentId", "legacyLiveConfigId");

  CREATE INDEX "ApiKey_deploymentId_idx" ON "ApiKey"("deploymentId");

  CREATE INDEX "Chat_deploymentId_idx" ON "Chat"("deploymentId");

  ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

  ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES "ConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

  ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_legacyAgentId_fkey" FOREIGN KEY ("legacyAgentId") REFERENCES "ApiLimits"("agentId") ON DELETE RESTRICT ON UPDATE CASCADE;

  ALTER TABLE "DeploymentChange" ADD CONSTRAINT "DeploymentChange_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

  ALTER TABLE "DeploymentChange" ADD CONSTRAINT "DeploymentChange_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES "ConfigVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

  ALTER TABLE "DeploymentChange" ADD CONSTRAINT "DeploymentChange_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

  ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

  ALTER TABLE "Chat" ADD CONSTRAINT "Chat_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES "Deployment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

  ALTER TABLE "Deployment" ADD CHECK (NOT enabled OR "configVersionId" IS NOT NULL),
    ADD CHECK ("dailySpendUsd" >= 0 AND "callsPerMinute" > 0);
  CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "DeploymentChange"
    FOR EACH ROW EXECUTE FUNCTION refuse_change();
  CREATE TRIGGER slug BEFORE INSERT ON "Deployment"
    FOR EACH ROW WHEN (NEW."legacyAgentId" IS NULL) EXECUTE FUNCTION assign_slug();

END $$;

-- Keep the single existing allowance, materialising implicit defaults only for
-- agents that actually had live settings, credentials or conversations.
INSERT INTO "ApiLimits" ("agentId")
SELECT "agentId" FROM "LiveConfig"
UNION SELECT "agentId" FROM "ApiKey" WHERE "agentId" IS NOT NULL
UNION SELECT "agentId" FROM "Chat" WHERE "agentId" IS NOT NULL
ON CONFLICT ("agentId") DO NOTHING;

-- Snapshot the most recent selection, even if it is no longer usable. Never
-- fall back to an earlier selection, or to the newest version of a config.
INSERT INTO "Deployment" (id, "projectId", name, slug, channel, "legacyAgentId",
                          "configVersionId", enabled, "callsPerMinute", "dailySpendUsd")
SELECT uuidv7(), a."projectId", a.name, a.slug, ch.channel, a.id, live."configVersionId",
       a."archivedAt" IS NULL AND p."archivedAt" IS NULL AND NOT p.demo
       AND c.id IS NOT NULL AND c."archivedAt" IS NULL
       AND (ch.channel='chat' OR EXISTS (
         SELECT FROM "ApiKey" k WHERE k."agentId"=a.id AND k."revokedAt" IS NULL
       )),
       lim."callsPerMinute", lim."dailySpendUsd"
FROM "Agent" a JOIN "Project" p ON p.id=a."projectId"
JOIN "ApiLimits" lim ON lim."agentId"=a.id
CROSS JOIN unnest(enum_range(NULL::"DeploymentChannel")) AS ch(channel)
LEFT JOIN LATERAL (
  SELECT "configVersionId" FROM "LiveConfig" WHERE "agentId"=a.id ORDER BY id DESC LIMIT 1
) live ON true
LEFT JOIN "ConfigVersion" v ON v.id=live."configVersionId"
LEFT JOIN "Config" c ON c.id=v."configId" AND c."projectId"=a."projectId"
ON CONFLICT ("legacyAgentId",channel) DO NOTHING;

-- Keep the source ids. Together with legacyAgentId, the immutable version
-- identifies each saved profile mapping without consulting a current profile.
INSERT INTO "DeploymentChange" ("deploymentId", "configVersionId", "changedById", "createdAt", "legacyLiveConfigId")
SELECT d.id, l."configVersionId", l."changedById", l."createdAt", l.id
FROM "LiveConfig" l JOIN "Deployment" d ON d."legacyAgentId"=l."agentId"
ORDER BY l.id
ON CONFLICT ("deploymentId", "legacyLiveConfigId") DO NOTHING;

-- Reuse each key in place, including revoked keys. Never copy a hash or alter a scope.
UPDATE "ApiKey" k SET "deploymentId"=d.id FROM "Deployment" d
WHERE k."deploymentId" IS NULL AND d."legacyAgentId"=k."agentId" AND d.channel='api';

-- Every old reply and charge stays on its one conversation. Neither the
-- conversation snapshot nor its update time changes during this backfill.
UPDATE "Chat" c SET "deploymentId"=d.id FROM "Deployment" d
WHERE c."deploymentId" IS NULL AND d."projectId"=c."projectId" AND d."legacyAgentId"=c."agentId"
  AND (d.channel='api')=(c."keyId" IS NOT NULL);

COMMIT;
