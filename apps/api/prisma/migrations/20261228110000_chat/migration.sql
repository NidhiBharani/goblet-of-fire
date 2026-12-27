-- AlterTable
ALTER TABLE "Config" ADD COLUMN     "slug" TEXT;

-- AlterTable
ALTER TABLE "Agent" ADD COLUMN     "slug" TEXT;

-- CreateTable
CREATE TABLE "LiveConfig" (
    "id" SERIAL NOT NULL,
    "agentId" UUID NOT NULL,
    "configVersionId" UUID NOT NULL,
    "changedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LiveConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiKey" (
    "id" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "details" BOOLEAN NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiLimits" (
    "agentId" UUID NOT NULL,
    "callsPerMinute" INTEGER NOT NULL DEFAULT 20,
    "dailySpendUsd" DECIMAL(65,30) NOT NULL DEFAULT 2,

    CONSTRAINT "ApiLimits_pkey" PRIMARY KEY ("agentId")
);

-- CreateTable
CREATE TABLE "Chat" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "accountId" UUID,
    "keyId" UUID,
    "session" TEXT,
    "oneShot" BOOLEAN NOT NULL DEFAULT false,
    "configVersionId" UUID,
    "config" JSON NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'starting',
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Chat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatSession" (
    "id" UUID NOT NULL,
    "chatId" UUID NOT NULL,
    "number" INTEGER NOT NULL,

    CONSTRAINT "ChatSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatReply" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "agentId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "answer" TEXT,
    "files" JSON NOT NULL DEFAULT '[]',
    "seconds" DOUBLE PRECISION,
    "failed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatReply_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatTraceEvent" (
    "replyId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "event" JSON NOT NULL,

    CONSTRAINT "ChatTraceEvent_pkey" PRIMARY KEY ("replyId","position")
);

-- CreateTable
CREATE TABLE "ChatModelCall" (
    "replyId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "purpose" TEXT NOT NULL,
    "modelAskedFor" TEXT NOT NULL,
    "realModel" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "costUsd" DECIMAL(65,30),
    "durationMs" INTEGER NOT NULL,
    "rateLimitWaitMs" INTEGER NOT NULL,
    "retries" INTEGER NOT NULL,
    "ending" TEXT NOT NULL,

    CONSTRAINT "ChatModelCall_pkey" PRIMARY KEY ("replyId","position")
);

-- CreateIndex
CREATE INDEX "LiveConfig_agentId_id_idx" ON "LiveConfig"("agentId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ApiKey_hash_key" ON "ApiKey"("hash");

-- CreateIndex
CREATE INDEX "Chat_state_idx" ON "Chat"("state");

-- CreateIndex
CREATE INDEX "Chat_agentId_createdAt_idx" ON "Chat"("agentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChatSession_chatId_number_key" ON "ChatSession"("chatId", "number");

-- CreateIndex
CREATE INDEX "ChatReply_agentId_createdAt_idx" ON "ChatReply"("agentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChatReply_sessionId_number_key" ON "ChatReply"("sessionId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Config_projectId_slug_key" ON "Config"("projectId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "Agent_projectId_slug_key" ON "Agent"("projectId", "slug");

-- AddForeignKey
ALTER TABLE "ChatSession" ADD CONSTRAINT "ChatSession_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "Chat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatReply" ADD CONSTRAINT "ChatReply_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ChatSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatTraceEvent" ADD CONSTRAINT "ChatTraceEvent_replyId_fkey" FOREIGN KEY ("replyId") REFERENCES "ChatReply"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatModelCall" ADD CONSTRAINT "ChatModelCall_replyId_fkey" FOREIGN KEY ("replyId") REFERENCES "ChatReply"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Allocate stable names on every creation path, including project copies and setup.
CREATE FUNCTION assign_slug() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  base text := coalesce(nullif(trim(both '-' from regexp_replace(lower(NEW.name),'[^a-z0-9]+','-','g')),''),lower(TG_TABLE_NAME));
  taken boolean;
  suffix int := 1;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_NAME),hashtext(NEW."projectId"::text));
  NEW.slug := base;
  LOOP
    EXECUTE format('SELECT EXISTS(SELECT FROM %I WHERE "projectId"=$1 AND slug=$2)', TG_TABLE_NAME)
      INTO taken USING NEW."projectId", NEW.slug;
    EXIT WHEN NOT taken;
    suffix := suffix + 1;
    NEW.slug := base || '-' || suffix;
  END LOOP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER slug BEFORE INSERT OR UPDATE OF slug ON "Agent" FOR EACH ROW EXECUTE FUNCTION assign_slug();
CREATE TRIGGER slug BEFORE INSERT OR UPDATE OF slug ON "Config" FOR EACH ROW EXECUTE FUNCTION assign_slug();
UPDATE "Agent" SET slug = '';
UPDATE "Config" SET slug = '';
ALTER TABLE "Agent" ALTER COLUMN slug SET NOT NULL;
ALTER TABLE "Config" ALTER COLUMN slug SET NOT NULL;
ALTER TABLE "LiveConfig" ADD FOREIGN KEY ("agentId") REFERENCES "Agent"(id),
  ADD FOREIGN KEY ("configVersionId") REFERENCES "ConfigVersion"(id),
  ADD FOREIGN KEY ("changedById") REFERENCES "Account"(id);
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "LiveConfig"
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
ALTER TABLE "ChatModelCall" ADD FOREIGN KEY ("replyId", position) REFERENCES "ChatTraceEvent"("replyId", position);
