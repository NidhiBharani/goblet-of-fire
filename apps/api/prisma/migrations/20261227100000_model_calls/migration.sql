-- CreateEnum
CREATE TYPE "ModelCallPurpose" AS ENUM ('agent');

-- CreateEnum
CREATE TYPE "ModelCallEnding" AS ENUM ('answered', 'refused_over_budget', 'provider_fault', 'refused_by_model', 'context_limit_passed', 'invalid_request', 'cancelled');

-- CreateTable
CREATE TABLE "ModelCall" (
    "attemptId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "purpose" "ModelCallPurpose" NOT NULL,
    "modelAskedFor" TEXT NOT NULL,
    "realModel" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "costUsd" DECIMAL(65,30),
    "durationMs" INTEGER NOT NULL,
    "rateLimitWaitMs" INTEGER NOT NULL,
    "retries" INTEGER NOT NULL,
    "ending" "ModelCallEnding" NOT NULL,

    CONSTRAINT "ModelCall_pkey" PRIMARY KEY ("attemptId","position")
);

-- AddForeignKey
ALTER TABLE "ModelCall" ADD CONSTRAINT "ModelCall_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "Attempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelCall" ADD CONSTRAINT "ModelCall_attemptId_position_fkey" FOREIGN KEY ("attemptId", "position") REFERENCES "TraceEvent"("attemptId", "position") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The model calls of the traces there are. The platform writes `type` first in every event, and a
-- trace may hold characters that PostgreSQL cannot take out of JSON as text (ADR-0009), so the
-- calls are found by how their JSON begins and no other event is opened.
INSERT INTO "ModelCall" (
    "attemptId", "position", "purpose", "modelAskedFor", "realModel", "inputTokens", "outputTokens",
    "costUsd", "durationMs", "rateLimitWaitMs", "retries", "ending"
)
SELECT
    "attemptId",
    "position",
    'agent',
    "event"->'settings_sent'->>'model',
    "event"->>'real_model',
    ("event"->>'input_tokens')::integer,
    ("event"->>'output_tokens')::integer,
    ("event"->>'cost_usd')::decimal,
    ("event"->>'duration_ms')::integer,
    ("event"->>'rate_limit_wait_ms')::integer,
    ("event"->>'retries')::integer,
    ("event"->>'ending')::"ModelCallEnding"
FROM "TraceEvent"
WHERE "event"::text LIKE '{"type":"model_call",%';
