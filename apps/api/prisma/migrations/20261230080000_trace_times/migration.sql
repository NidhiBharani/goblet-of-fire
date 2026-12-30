-- Two times that figures are added up from get columns of their own (ADR-0009), so that no page and
-- no spending check has to open the traces of every trial for them.

-- When a model call was made.
ALTER TABLE "ModelCall" ADD COLUMN "at" TIMESTAMPTZ(3);
UPDATE "ModelCall" m SET "at" = (e.event->>'time')::timestamptz
  FROM "TraceEvent" e WHERE e."attemptId" = m."attemptId" AND e.position = m.position;
-- An orchestrator from before this migration can store calls until it is replaced.
ALTER TABLE "ModelCall" ALTER COLUMN "at" SET NOT NULL, ALTER COLUMN "at" SET DEFAULT now();

-- How long the tool of a tool result took. Without a duration it is the time since its call.
ALTER TABLE "TraceEvent" ADD COLUMN "toolMs" DOUBLE PRECISION;
WITH events AS MATERIALIZED (
  -- PostgreSQL cannot read any field of an event that holds a NUL or half a surrogate pair. Neither
  -- is in a field used here, so leave both out. A backslash that is itself escaped starts neither.
  SELECT "attemptId", position,
         regexp_replace(event::text, '(?<!\\)((?:\\\\)*)\\u(?:0000|d[89a-f][0-9a-f]{2})', '\1', 'gi')::json AS event
  FROM "TraceEvent" WHERE event::text ~ '"tool_(call|result)"'
), tools AS MATERIALIZED (
  SELECT "attemptId", position, event->>'type' AS type, event->>'call_id' AS call,
         date_trunc('milliseconds', (event->>'time')::timestamptz) AS at,
         (event->>'duration_ms')::float8 AS duration
  FROM events WHERE event->>'type' IN ('tool_call', 'tool_result')
), placed AS (
  -- A result belongs to the last call before it with the same id.
  SELECT *, count(*) FILTER (WHERE type = 'tool_call')
              OVER (PARTITION BY "attemptId", call ORDER BY position) AS calls
  FROM tools
), timed AS (
  SELECT *, first_value(at) OVER (PARTITION BY "attemptId", call, calls ORDER BY position) AS called
  FROM placed
)
UPDATE "TraceEvent" e
  SET "toolMs" = COALESCE(t.duration, CASE WHEN t.calls = 0 THEN 0
    ELSE GREATEST(extract(epoch FROM t.at - t.called) * 1000, 0) END)
  FROM timed t
  WHERE t.type = 'tool_result' AND e."attemptId" = t."attemptId" AND e.position = t.position;
CREATE INDEX "TraceEvent_toolMs_idx" ON "TraceEvent" ("attemptId") INCLUDE ("toolMs") WHERE "toolMs" IS NOT NULL;

-- The few events that the validity of an experiment reads. The condition is the one in `readEvidence`.
CREATE INDEX "TraceEvent_evidence_idx" ON "TraceEvent" ("attemptId", position)
  WHERE event::text ~ '"type": ?"(memory_loaded|memory_written|limit_reached)"';
