-- PostgreSQL 18 baseline for new installations. Prisma owns its migration ledger.
BEGIN;
SET LOCAL check_function_bodies = false;

CREATE TYPE public."AttemptState" AS ENUM (
    'running',
    'completed',
    'timed_out',
    'fault',
    'graded',
    'cancelled'
);

CREATE TYPE public."CapabilityKind" AS ENUM (
    'adapter',
    'model_family',
    'pair'
);

CREATE TYPE public."DeploymentChannel" AS ENUM (
    'chat',
    'api'
);

CREATE TYPE public."ExperimentState" AS ENUM (
    'draft',
    'running',
    'paused',
    'completed',
    'cancelled'
);

CREATE TYPE public."Measure" AS ENUM (
    'memory',
    'skill',
    'control'
);

CREATE TYPE public."ModelCallEnding" AS ENUM (
    'answered',
    'refused_over_budget',
    'provider_fault',
    'refused_by_model',
    'context_limit_passed',
    'invalid_request',
    'cancelled'
);

CREATE TYPE public."ModelCallPurpose" AS ENUM (
    'agent',
    'web_draft',
    'judge',
    'calibration',
    'rubric_test',
    'ai_review',
    'pilot',
    'model_test',
    'failure_suggestion'
);

CREATE TYPE public."ModelJob" AS ENUM (
    'judge',
    'ai_reviewer',
    'default_model'
);

CREATE TYPE public."ModelState" AS ENUM (
    'discovered',
    'draft',
    'approved',
    'disabled',
    'retired'
);

CREATE TYPE public."NetworkPolicy" AS ENUM (
    'no_internet',
    'limited',
    'internet'
);

CREATE TYPE public."PauseReason" AS ENUM (
    'by_hand',
    'spending_cap',
    'proxy_link',
    'project_budget',
    'config_unavailable'
);

CREATE TYPE public."Role" AS ENUM (
    'engineer',
    'author',
    'reviewer',
    'decision_maker'
);

CREATE TYPE public."RunEventType" AS ENUM (
    'started',
    'rate_limited',
    'retried',
    'not_scored',
    'paused',
    'resumed',
    'concurrent_trials_changed',
    'spending_cap_changed',
    'completed',
    'cancelled'
);

CREATE TYPE public."StatisticalCalibrationState" AS ENUM (
    'waiting',
    'not_reachable',
    'too_large',
    'worked_out'
);

CREATE TYPE public."TrialResult" AS ENUM (
    'passed',
    'failed_wrong_result',
    'failed_out_of_budget',
    'failed_harness_crash',
    'failed_broke_container',
    'failed_model_refused',
    'failed_awaiting_diagnosis',
    'not_scored_provider_fault',
    'not_scored_container_fault',
    'not_scored_settings_mismatch',
    'not_scored_judge_fault'
);

CREATE TYPE public."TrialState" AS ENUM (
    'planned',
    'queued',
    'running',
    'completed',
    'timed_out',
    'fault',
    'graded',
    'cancelled'
);

-- Functions use the project search path at runtime. Some refer to tables and
-- functions declared later in this transaction.
CREATE FUNCTION public.assign_slug() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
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
$_$;

CREATE FUNCTION public.default_task_set() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."taskSetId" := NEW."projectId";
  RETURN NEW;
END $$;

CREATE FUNCTION public.first_task_set() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 INSERT INTO "TaskSet" VALUES (NEW.id, NEW.id, 'Project tasks', '{}');
 RETURN NEW;
END $$;

CREATE FUNCTION public.index_task_steps() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO "TaskStep"
  SELECT (jsonb_populate_record(NULL::"TaskStep", step || jsonb_build_object(
    'taskVersionId', NEW.id, 'position', ordinal
  ))).*
  FROM jsonb_array_elements(NEW."stepData") WITH ORDINALITY AS instructions(step, ordinal);
  RETURN NEW;
END $$;

CREATE FUNCTION public.item_dependents(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
    LANGUAGE sql STABLE
    AS $$
  SELECT * FROM item_dependents_without_legacy_profiles(k,item)
  UNION ALL
  SELECT 'historical_agent',a.id,a.name FROM "Agent" a WHERE k='profile' AND a."profileId"=item
$$;

CREATE FUNCTION public.item_dependents_without_deployments(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
    LANGUAGE sql STABLE
    AS $$
  SELECT * FROM item_dependents_without_drafts(k, item)
  UNION ALL
  SELECT 'experiment', e.id, e.name FROM "Experiment" e
  WHERE k = 'config' AND e.state = 'draft' AND EXISTS (
    SELECT FROM "ConfigVersion" v
    WHERE v."configId" = item AND (
      e.plan->>'baselineId' = v.id::text OR
      e.plan->'compared' @> jsonb_build_array(jsonb_build_object('configVersionId', v.id))
    )
  )
$$;

CREATE FUNCTION public.item_dependents_without_drafts(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
    LANGUAGE sql STABLE
    AS $$
  SELECT * FROM item_dependents_without_sets(k, item)
  UNION ALL
  SELECT 'task_set', v.id, s.name || ' version ' || v.number
  FROM "TaskSetVersion" v JOIN "TaskSet" s ON s.id = v."setId"
  WHERE k = 'task' AND EXISTS (
    SELECT FROM "TaskVersion" t
    WHERE t."taskId" = item AND t.id = ANY(v."taskVersionIds")
  )
$$;

CREATE FUNCTION public.item_dependents_without_legacy_profiles(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
    LANGUAGE sql STABLE
    AS $$
  SELECT * FROM item_dependents_without_deployments(k,item)
  UNION
  SELECT 'live_config',v.id,d.name FROM "DeploymentChange" h
  JOIN "Deployment" d ON d.id=h."deploymentId"
  JOIN "ConfigVersion" v ON v.id=h."configVersionId"
  WHERE k='config' AND v."configId"=item AND h."legacyLiveConfigId" IS NULL
$$;

CREATE FUNCTION public.item_dependents_without_locked_profiles(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
    LANGUAGE plpgsql STABLE
    AS $$
#variable_conflict use_column
BEGIN
 RETURN QUERY
 WITH members AS (
   SELECT t.id FROM "Trial" t JOIN "Run" r ON r.id=t."runId" WHERE k='experiment' AND r."experimentId"=item
 ), evidence AS (
   SELECT m.id FROM members m
   UNION ALL SELECT t.id FROM "Trial" t JOIN "CrossCheck" c ON c.id=t."crossCheckId"
   WHERE c."trialId" IN (SELECT * FROM members)
 ), profiles AS (SELECT v.id FROM "BehaviourProfileVersion" v WHERE k='profile' AND v."profileId"=item),
 configs AS (SELECT c.id FROM "ConfigVersion" c WHERE k='config' AND c."configId"=item),
 tasks AS (SELECT v.id FROM "TaskVersion" v JOIN "Task" t ON t.id=v."taskId"
           WHERE (k='task' AND t.id=item) OR (k='agent' AND t."agentId"=item)),
 trials AS (
   SELECT t.id,t."runId" FROM "Trial" t WHERE t."configVersionId" IN (SELECT * FROM configs)
   OR t."taskVersionId" IN (SELECT * FROM tasks) OR t."profileVersionId" IN (SELECT * FROM profiles)
   OR EXISTS (SELECT FROM "TrialScore" s WHERE s."trialId"=t.id AND s."taskVersionId" IN (SELECT * FROM tasks))
 ),
 runs AS (
   SELECT r.* FROM "Run" r WHERE r."configVersionId" IN (SELECT * FROM configs)
   OR r.id IN (SELECT "runId" FROM trials)
 )
 SELECT 'experiment',e.id,e.name FROM "Experiment" e WHERE k='experiment' AND
 (e."repeatedFromId"=item OR e."followsId"=item OR (e.id=item AND e.state IN ('running','paused')))
 UNION ALL SELECT 'calibration_reply',a.id,'Calibration reply '||a.number FROM "AddedReply" a
 WHERE a."trialId" IN (SELECT * FROM evidence)
 UNION ALL SELECT 'suggestion_response',s."trialId",'Suggestion response on trial '||s."trialId"
 FROM "SuggestionResponse" s WHERE s."trialId" IN (SELECT * FROM evidence)
 OR EXISTS (SELECT FROM jsonb_array_elements(s.evidence->'basedOn') source JOIN evidence e ON e.id::text=source->>'trialId')
 UNION ALL SELECT 'report_decision',d.id,e.name||' decision on report '||d.number FROM "ReportDecision" d
 JOIN "Experiment" e ON e.id=d."experimentId" WHERE k='experiment' AND e.id=item
 UNION ALL SELECT 'report',e.id,e.name||' report '||v.number FROM "ReportVersion" v
 JOIN "Experiment" e ON e.id=v."experimentId" WHERE (k='experiment' AND e.id=item) OR e.id IN (SELECT "experimentId" FROM runs)
 UNION ALL SELECT 'run',r.id,e.name||' run '||r.number FROM runs r JOIN "Experiment" e ON r."experimentId"=e.id
 UNION ALL SELECT 'trial',t.id,'Trial '||t.id FROM trials t
 UNION ALL SELECT 'chat',c.id,'Chat '||c.id FROM "Chat" c WHERE (k='agent' AND c."agentId"=item)
 OR c."configVersionId" IN (SELECT * FROM configs) OR c.config->>'profileVersionId' IN (SELECT p.id::text FROM profiles p)
 UNION ALL SELECT 'live_config',l."configVersionId",a.name FROM "LiveConfig" l JOIN "Agent" a ON a.id=l."agentId"
 JOIN "ConfigVersion" v ON v.id=l."configVersionId"
 WHERE (k='agent' AND a.id=item) OR v.id IN (SELECT * FROM configs) OR (k='profile' AND (a."profileId"=item OR EXISTS (SELECT FROM profiles p WHERE v.settings::text LIKE '%'||p.id::text||'%')))
 UNION ALL SELECT 'task',t.id,t.name FROM "Task" t WHERE k='agent' AND t."agentId"=item
 UNION ALL SELECT 'config',c.id,c.name FROM "Config" c JOIN "ConfigVersion" v ON v."configId"=c.id
 WHERE k='config' AND c.id<>item AND v."startedFromId" IN (SELECT * FROM configs);
END $$;

CREATE FUNCTION public.item_dependents_without_sets(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
    LANGUAGE sql STABLE
    AS $$
  SELECT * FROM item_dependents_without_locked_profiles(k, item)
  UNION ALL
  SELECT DISTINCT 'config', p."configId", p.name
  FROM config_profile_versions p
  WHERE k = 'profile' AND p."profileId" = item
$$;

CREATE FUNCTION public.join_task_set() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE "TaskSet" SET "taskIds"=array_append("taskIds",NEW.id) WHERE id=NEW."taskSetId";
  RETURN NEW;
END $$;

-- Check exact pins in saved settings, including matrix overrides (ADR-0017).
CREATE FUNCTION public.library_pins(k text, item uuid) RETURNS TABLE(pin uuid, project uuid, resolved jsonb, request jsonb)
    LANGUAGE sql STABLE
    AS $$
 SELECT v.id,c."projectId",jsonb_build_object('modelConfigVersionId',v.id),jsonb_build_object('modelConfigVersionIds',jsonb_build_array(v.id))
 FROM "ModelConfigVersion" v JOIN "ModelConfig" c ON c.id=v."configId" WHERE k='model_config' AND c.id=item
 UNION ALL
 SELECT v.id,c."projectId",jsonb_build_object('harnessConfigVersionId',v.id),jsonb_build_object('harnessConfigVersionIds',jsonb_build_array(v.id))
 FROM "HarnessConfigVersion" v JOIN "HarnessConfig" c ON c.id=v."configId" WHERE k='harness_config' AND c.id=item
 UNION ALL
 SELECT v.id,s."projectId",jsonb_build_object('harnessSettings',jsonb_build_object('skillVersionIds',jsonb_build_array(v.id))),
   jsonb_build_object('settings',jsonb_build_object('skillVersionIds',jsonb_build_array(jsonb_build_array(v.id))))
 FROM "SkillVersion" v JOIN "Skill" s ON s.id=v."skillId" WHERE k='skill' AND s.id=item
 UNION ALL
 SELECT v.id,s."projectId",jsonb_build_object('harnessSettings',jsonb_build_object('seedMemoryVersionId',v.id)),
   jsonb_build_object('settings',jsonb_build_object('seedMemoryVersionId',jsonb_build_array(v.id)))
 FROM "SeedMemoryVersion" v JOIN "SeedMemory" s ON s.id=v."seedMemoryId" WHERE k='seed_memory' AND s.id=item
$$;

-- Private snapshots left over from a replaced draft are not themselves evidence.
CREATE FUNCTION public.library_snapshots(k text, item uuid) RETURNS TABLE(id uuid, parent uuid)
    LANGUAGE sql STABLE
    AS $$
 SELECT DISTINCT v.id,v."configId" FROM library_pins(k,item) p
 JOIN "Config" c ON c."projectId"=p.project JOIN "ConfigVersion" v ON v."configId"=c.id
 WHERE v."modelConfigVersionId" IS NOT NULL AND (
   (k='model_config' AND v."modelConfigVersionId"=p.pin) OR
   (k='harness_config' AND v."harnessConfigVersionId"=p.pin) OR
   v."harnessSettings" @> (p.resolved->'harnessSettings'))
$$;

CREATE FUNCTION public.managed_dependents(k text, item uuid) RETURNS TABLE(kind text, id uuid, name text)
    LANGUAGE plpgsql STABLE
    AS $$
#variable_conflict use_column
BEGIN
 IF k='deployment' THEN
   RETURN QUERY SELECT 'chat'::text,c.id,'Chat'::text FROM "Chat" c WHERE c."deploymentId"=item
     UNION ALL SELECT 'api_key',a.id,a.name FROM "ApiKey" a WHERE a."deploymentId"=item
     UNION ALL SELECT 'deployment',d.id,d.name FROM "Deployment" d WHERE d.id=item AND (d.enabled OR d."legacyAgentId" IS NOT NULL);
 ELSIF k IN ('model_config','harness_config','skill','seed_memory') THEN
   RETURN QUERY WITH pins AS (SELECT * FROM library_pins(k,item)),
     snapshots AS (SELECT * FROM library_snapshots(k,item))
   SELECT 'harness_config'::text,h.id,h.name FROM pins p JOIN "HarnessConfig" h ON h."projectId"=p.project
     JOIN "HarnessConfigVersion" v ON v."configId"=h.id WHERE v.settings @> (p.resolved->'harnessSettings')
   UNION SELECT 'profile',b.id,b.name FROM pins p JOIN "BehaviourProfile" b ON b."projectId"=p.project
     JOIN "BehaviourProfileVersion" v ON v."profileId"=b.id
     WHERE (k='skill' AND p.pin=ANY(v."skillVersionIds")) OR (k='seed_memory' AND p.pin=v."seedMemoryVersionId")
   UNION SELECT 'project_defaults',b.id,b.name FROM pins p JOIN "Project" b ON b.id=p.project WHERE b."experimentDefaults" @> p.resolved
   UNION SELECT 'saved_setup',s.id,s.name FROM pins p JOIN "SavedSetup" s ON s."projectId"=p.project
     WHERE s.plan->'matrixRequest' @> p.request
   UNION SELECT 'experiment',e.id,e.name FROM pins p JOIN "Experiment" e ON e."projectId"=p.project
     WHERE e.plan #> '{matrix,request}' @> p.request OR
       e.plan #> '{matrix,cells}' @> jsonb_build_array(jsonb_build_object('selected',true,'resolved',p.resolved))
   UNION SELECT 'chat',c.id,'Chat' FROM pins p JOIN "Chat" c ON c."projectId"=p.project WHERE c.config::jsonb @> p.resolved
   UNION SELECT 'deployment',d.id,d.name FROM snapshots s JOIN "DeploymentChange" h ON h."configVersionId"=s.id
     JOIN "Deployment" d ON d.id=h."deploymentId"
   UNION SELECT dep.* FROM snapshots s CROSS JOIN LATERAL item_dependents('config',s.parent) dep WHERE dep.kind <> 'live_config';
 ELSE
   RETURN QUERY SELECT * FROM item_dependents(k,item);
 END IF;
END $$;

CREATE FUNCTION public.protect_activity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'Activity is insert-only';
END $$;

-- Only a scoped delete transaction can remove an unused item's versions.
CREATE FUNCTION public.refuse_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP = 'DELETE' AND current_setting('goblet.delete_item', true) = 'on'
    AND TG_TABLE_NAME IN ('ConfigVersion','TaskVersion','BehaviourProfileVersion','Diagnosis','RevisedResults','FailureLabel','PlatformModelCall',
                          'ModelConfigVersion','HarnessConfigVersion','SkillVersion','SeedMemoryVersion','DeploymentChange')
 THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'A row of "%" is never changed or deleted. Add a new one.', TG_TABLE_NAME;
END $$;

CREATE TABLE public."AccessRequest" (
    key text NOT NULL,
    "askedAt" timestamp(3) with time zone NOT NULL
);

-- Tables, sequences and views
CREATE TABLE public."Account" (
    id uuid NOT NULL,
    email text NOT NULL,
    name text NOT NULL,
    admin boolean DEFAULT false NOT NULL,
    "passwordHash" text,
    "passwordVersion" integer DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "confirmationExpiresAt" timestamp(3) with time zone,
    "confirmationHash" text,
    "deactivatedAt" timestamp(3) with time zone,
    "emailConfirmedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP,
    "pendingEmail" text
);

CREATE TABLE public."AccountSettings" (
    id integer NOT NULL,
    policy jsonb NOT NULL
);

CREATE TABLE public."ActivityEntry" (
    id uuid NOT NULL,
    at timestamp(3) with time zone DEFAULT clock_timestamp() NOT NULL,
    "accountId" uuid NOT NULL,
    "personName" text NOT NULL,
    action text NOT NULL,
    "targetKind" text NOT NULL,
    "targetId" uuid,
    "targetName" text NOT NULL,
    "projectId" uuid,
    detail text DEFAULT ''::text NOT NULL
);

CREATE TABLE public."AddedReply" (
    id uuid NOT NULL,
    number integer NOT NULL,
    "trialId" uuid NOT NULL,
    "accountId" uuid NOT NULL,
    "knownBad" boolean NOT NULL,
    state text DEFAULT 'marking'::text NOT NULL,
    evidence json NOT NULL,
    marks jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT "AddedReply_state_check" CHECK ((state = ANY (ARRAY['marking'::text, 'labelled'::text])))
);

CREATE SEQUENCE public."AddedReply_number_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public."AddedReply_number_seq" OWNED BY public."AddedReply".number;

CREATE TABLE public."Agent" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    name text NOT NULL,
    "createdById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "profileId" uuid,
    "ownerId" uuid NOT NULL,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    slug text NOT NULL
);

CREATE TABLE public."ApiKey" (
    id uuid NOT NULL,
    "agentId" uuid,
    name text NOT NULL,
    hash text NOT NULL,
    details boolean NOT NULL,
    "revokedAt" timestamp(3) with time zone,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "deploymentId" uuid,
    "legacyArchivedAt" timestamp(3) with time zone
);

CREATE TABLE public."ApiLimits" (
    "agentId" uuid NOT NULL,
    "callsPerMinute" integer DEFAULT 20 NOT NULL,
    "dailySpendUsd" numeric(65,30) DEFAULT 2 NOT NULL
);

CREATE TABLE public."Attempt" (
    id uuid NOT NULL,
    "trialId" uuid NOT NULL,
    number integer NOT NULL,
    state public."AttemptState" DEFAULT 'running'::public."AttemptState" NOT NULL,
    ending public."TrialResult",
    reason text,
    output json,
    "networkUse" jsonb,
    "startedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP,
    "endedAt" timestamp(3) with time zone,
    "stepGrades" json
);

CREATE TABLE public."BehaviourProfile" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    name text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "createdById" uuid NOT NULL,
    "ownerId" uuid NOT NULL,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    "harnessName" text
);

CREATE TABLE public."BehaviourProfileVersion" (
    id uuid NOT NULL,
    "profileId" uuid NOT NULL,
    number integer NOT NULL,
    note text NOT NULL,
    "savedById" uuid,
    "startedFromId" uuid,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "contentHash" text NOT NULL,
    instructions text NOT NULL,
    "seedMemoryVersionId" uuid,
    "skillVersionIds" uuid[]
);

CREATE TABLE public."BudgetAlert" (
    "projectId" uuid NOT NULL,
    month text NOT NULL
);

CREATE TABLE public."CalibrationLabel" (
    number integer NOT NULL,
    labels jsonb NOT NULL,
    "accountId" uuid NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL
);

CREATE TABLE public."CapabilityEntry" (
    id uuid NOT NULL,
    kind public."CapabilityKind" NOT NULL,
    name text NOT NULL,
    "harnessVersions" text[],
    entry jsonb NOT NULL,
    number integer NOT NULL,
    note text NOT NULL,
    "savedById" uuid,
    "startedFromId" uuid,
    "contentHash" text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public."CapabilityTest" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    "versionId" uuid NOT NULL,
    "testedById" uuid NOT NULL,
    "testedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    results jsonb NOT NULL
);

CREATE TABLE public."Chat" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    "agentId" uuid,
    "accountId" uuid,
    "keyId" uuid,
    session text,
    "oneShot" boolean DEFAULT false NOT NULL,
    "configVersionId" uuid,
    config json NOT NULL,
    state text DEFAULT 'starting'::text NOT NULL,
    reason text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL,
    "deploymentId" uuid
);

CREATE TABLE public."ChatModelCall" (
    "replyId" uuid NOT NULL,
    "position" integer NOT NULL,
    purpose text NOT NULL,
    "modelAskedFor" text NOT NULL,
    "realModel" text,
    "inputTokens" integer,
    "outputTokens" integer,
    "costUsd" numeric(65,30),
    "durationMs" integer NOT NULL,
    "rateLimitWaitMs" integer NOT NULL,
    retries integer NOT NULL,
    ending text NOT NULL
);

CREATE TABLE public."ChatReply" (
    id uuid NOT NULL,
    "sessionId" uuid NOT NULL,
    "agentId" uuid,
    number integer NOT NULL,
    text text NOT NULL,
    answer text,
    files json DEFAULT '[]'::json NOT NULL,
    seconds double precision,
    failed boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public."ChatSession" (
    id uuid NOT NULL,
    "chatId" uuid NOT NULL,
    number integer NOT NULL
);

CREATE TABLE public."ChatTraceEvent" (
    "replyId" uuid NOT NULL,
    "position" integer NOT NULL,
    event json NOT NULL
);

CREATE TABLE public."Config" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    name text NOT NULL,
    "createdById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "ownerId" uuid NOT NULL,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    slug text NOT NULL
);

CREATE TABLE public."ConfigVersion" (
    id uuid NOT NULL,
    "configId" uuid NOT NULL,
    number integer NOT NULL,
    note text NOT NULL,
    "harnessBuildId" uuid NOT NULL,
    "modelEntryId" uuid NOT NULL,
    settings jsonb NOT NULL,
    "contentHash" text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "savedById" uuid,
    "startedFromId" uuid,
    "harnessConfigVersionId" uuid,
    "harnessSettings" jsonb,
    "modelConfigVersionId" uuid,
    "modelEntryVersionId" uuid,
    CONSTRAINT complete_config_selection CHECK ((num_nonnulls("modelConfigVersionId", "harnessConfigVersionId", "modelEntryVersionId", "harnessSettings") = ANY (ARRAY[0, 4])))
);

CREATE TABLE public."CrossCheck" (
    id uuid NOT NULL,
    "trialId" uuid NOT NULL,
    hypothesis text NOT NULL,
    "startedById" uuid NOT NULL,
    at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."CrossCheckEstimate" (
    "trialId" uuid NOT NULL,
    "byId" uuid NOT NULL,
    selection text NOT NULL
);

CREATE TABLE public."CustomRole" (
    id uuid NOT NULL,
    name text NOT NULL,
    grants jsonb NOT NULL
);

CREATE TABLE public."DeletedSpend" (
    "projectId" uuid NOT NULL,
    month text NOT NULL,
    purpose text NOT NULL,
    usd numeric NOT NULL,
    unknown bigint NOT NULL
);

CREATE TABLE public."DemoPage" (
    path text NOT NULL,
    answer json NOT NULL
);

CREATE TABLE public."Deployment" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    channel public."DeploymentChannel" NOT NULL,
    "configVersionId" uuid,
    enabled boolean DEFAULT false NOT NULL,
    "callsPerMinute" integer DEFAULT 20 NOT NULL,
    "dailySpendUsd" numeric(65,30) DEFAULT 2 NOT NULL,
    "legacyAgentId" uuid,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    CONSTRAINT "Deployment_check" CHECK (((NOT enabled) OR ("configVersionId" IS NOT NULL))),
    CONSTRAINT "Deployment_check1" CHECK ((("dailySpendUsd" >= (0)::numeric) AND ("callsPerMinute" > 0))),
    CONSTRAINT archived_deployment_off CHECK ((("archivedAt" IS NULL) OR (NOT enabled)))
);

CREATE TABLE public."DeploymentChange" (
    id integer NOT NULL,
    "deploymentId" uuid NOT NULL,
    "configVersionId" uuid,
    "changedById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "legacyLiveConfigId" integer,
    action text DEFAULT 'published'::text NOT NULL,
    enabled boolean,
    "callsPerMinute" integer,
    "dailySpendUsd" numeric(65,30),
    "restoredFromId" integer
);

CREATE SEQUENCE public."DeploymentChange_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public."DeploymentChange_id_seq" OWNED BY public."DeploymentChange".id;

CREATE TABLE public."Diagnosis" (
    id uuid NOT NULL,
    "trialId" uuid NOT NULL,
    number integer NOT NULL,
    cause text NOT NULL,
    note text NOT NULL,
    "byId" uuid NOT NULL,
    at timestamp(3) with time zone DEFAULT clock_timestamp() NOT NULL,
    "crossCheckId" uuid,
    "taskVersionId" uuid NOT NULL,
    "afterCompletion" boolean NOT NULL,
    "suggestionId" text,
    CONSTRAINT "Diagnosis_cause_check" CHECK ((cause = ANY (ARRAY['model'::text, 'harness'::text, 'config'::text, 'task'::text, 'platform'::text])))
);

CREATE TABLE public."Email" (
    id uuid NOT NULL,
    kind text NOT NULL,
    "to" text NOT NULL,
    text text,
    "senderId" uuid,
    "projectId" uuid,
    state text DEFAULT 'waiting'::text NOT NULL,
    tries integer DEFAULT 0 NOT NULL,
    "lastError" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "sentAt" timestamp(3) with time zone,
    "nextAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "expiresAt" timestamp(3) with time zone
);

CREATE TABLE public."EmailOptOut" (
    "accountId" uuid NOT NULL,
    kind text NOT NULL,
    CONSTRAINT "EmailOptOut_kind_check" CHECK ((kind <> ALL (ARRAY['email_confirmation'::text, 'password_reset'::text, 'invitation'::text, 'access_change'::text])))
);

CREATE TABLE public."Experiment" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    "ownerId" uuid NOT NULL,
    name text NOT NULL,
    state public."ExperimentState" DEFAULT 'draft'::public."ExperimentState" NOT NULL,
    plan jsonb NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "lockedAt" timestamp(3) with time zone,
    "plannedComparisons" integer,
    seed integer,
    variable text,
    "concurrentTrials" integer,
    estimate jsonb,
    "lastTurnAt" timestamp(3) with time zone,
    "pauseReason" public."PauseReason",
    "spendingCap" jsonb,
    "copiedFromId" uuid,
    "providerFaults" integer DEFAULT 0 NOT NULL,
    "firstFaultAt" timestamp(3) with time zone,
    "createdById" uuid NOT NULL,
    "repeatedFromId" uuid,
    "repeatChanges" text[] DEFAULT ARRAY[]::text[] NOT NULL,
    "repeatTokenLimit" integer,
    "followsId" uuid,
    "taskReviews" jsonb,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid
);

CREATE TABLE public."ExperimentLimitsVersion" (
    number integer NOT NULL,
    "minutesPerTrial" integer NOT NULL,
    "tokensPerTrial" integer NOT NULL,
    "concurrentTrials" integer NOT NULL,
    processors integer NOT NULL,
    "memoryGb" integer NOT NULL,
    "diskGb" integer NOT NULL,
    addresses text[],
    "savedById" uuid,
    "savedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public."ExperimentResults" (
    "experimentId" uuid NOT NULL,
    "awaitingDiagnosis" integer NOT NULL,
    "countedAsFailures" jsonb NOT NULL,
    "leftOut" jsonb NOT NULL,
    request jsonb
);

CREATE TABLE public."FailureLabel" (
    id uuid NOT NULL,
    "trialId" uuid NOT NULL,
    category text NOT NULL,
    source text NOT NULL,
    evidence json NOT NULL,
    note text,
    "byId" uuid,
    at timestamp(3) with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "FailureLabel_category_check" CHECK ((category = ANY (ARRAY['harness_crash'::text, 'loop'::text, 'limit_reached'::text, 'invalid_tool_arguments'::text, 'stopped_early'::text, 'graders_disagree'::text, 'wrong_tool'::text, 'unknown'::text]))),
    CONSTRAINT "FailureLabel_source_check" CHECK ((source = ANY (ARRAY['rule'::text, 'suggestion'::text, 'person'::text])))
);

CREATE TABLE public."HarnessBuild" (
    id uuid NOT NULL,
    name text NOT NULL,
    version text NOT NULL,
    image text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    number integer,
    note text,
    "savedById" uuid,
    "startedFromId" uuid,
    settings jsonb
);

CREATE TABLE public."HarnessBuildStatus" (
    "harnessBuildId" uuid NOT NULL,
    installed boolean DEFAULT true NOT NULL,
    kit jsonb
);

CREATE TABLE public."HarnessConfig" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    name text NOT NULL,
    "ownerId" uuid NOT NULL,
    "createdById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    disabled boolean DEFAULT false NOT NULL,
    starter boolean DEFAULT false NOT NULL
);

CREATE TABLE public."HarnessConfigVersion" (
    id uuid NOT NULL,
    "configId" uuid NOT NULL,
    number integer NOT NULL,
    note text NOT NULL,
    "savedById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "startedFromId" uuid,
    "harnessBuildId" uuid NOT NULL,
    settings jsonb NOT NULL,
    "contentHash" text NOT NULL
);

CREATE TABLE public."Invitation" (
    id uuid NOT NULL,
    email text NOT NULL,
    "projectId" uuid,
    role text,
    "invitedBy" text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL,
    "acceptedAt" timestamp(3) with time zone,
    "cancelledAt" timestamp(3) with time zone
);

CREATE TABLE public."InvitationLink" (
    "tokenHash" text NOT NULL,
    "invitationId" uuid NOT NULL,
    ended boolean DEFAULT false NOT NULL
);

CREATE TABLE public."JudgeCalibration" (
    id uuid NOT NULL,
    "modelEntryId" uuid NOT NULL,
    "realModel" text,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    state text NOT NULL,
    labels jsonb NOT NULL,
    marks json NOT NULL,
    figures jsonb,
    error text,
    "projectId" uuid
);

CREATE TABLE public."LegacyDeploymentProfile" (
    "deploymentId" uuid NOT NULL,
    "configVersionId" uuid NOT NULL,
    "profileVersionId" uuid
);

CREATE TABLE public."LiveConfig" (
    id integer NOT NULL,
    "agentId" uuid NOT NULL,
    "configVersionId" uuid NOT NULL,
    "changedById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE SEQUENCE public."LiveConfig_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public."LiveConfig_id_seq" OWNED BY public."LiveConfig".id;

CREATE TABLE public."MailServer" (
    id integer NOT NULL,
    host text NOT NULL,
    port integer NOT NULL,
    security text NOT NULL,
    username text NOT NULL,
    "encryptedPassword" text,
    "from" text NOT NULL
);

CREATE TABLE public."ModelAssignment" (
    id uuid NOT NULL,
    job public."ModelJob" NOT NULL,
    "modelEntryId" uuid NOT NULL,
    "savedById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    reason text
);

CREATE TABLE public."ModelCall" (
    "attemptId" uuid NOT NULL,
    "position" integer NOT NULL,
    purpose public."ModelCallPurpose" NOT NULL,
    "modelAskedFor" text NOT NULL,
    "realModel" text,
    "inputTokens" integer,
    "outputTokens" integer,
    "costUsd" numeric(65,30),
    "durationMs" integer NOT NULL,
    "rateLimitWaitMs" integer NOT NULL,
    retries integer NOT NULL,
    ending public."ModelCallEnding" NOT NULL
);

CREATE TABLE public."ModelConfig" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    name text NOT NULL,
    "ownerId" uuid NOT NULL,
    "createdById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    disabled boolean DEFAULT false NOT NULL
);

CREATE TABLE public."ModelConfigVersion" (
    id uuid NOT NULL,
    "configId" uuid NOT NULL,
    number integer NOT NULL,
    note text NOT NULL,
    "savedById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "startedFromId" uuid,
    "modelEntryVersionId" uuid NOT NULL,
    settings jsonb NOT NULL,
    "contentHash" text NOT NULL
);

CREATE TABLE public."ModelEntry" (
    id uuid NOT NULL,
    name text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "currentVersionId" uuid,
    "lastSeenAt" timestamp(3) with time zone,
    state public."ModelState" DEFAULT 'discovered'::public."ModelState" NOT NULL,
    warning text,
    reported jsonb
);

CREATE TABLE public."ModelEntryVersion" (
    id uuid NOT NULL,
    "modelEntryId" uuid NOT NULL,
    number integer NOT NULL,
    family text,
    "realModel" text,
    "contextWindow" integer,
    "maxOutputTokens" integer,
    "inputPricePerMillion" numeric(65,30),
    "outputPricePerMillion" numeric(65,30),
    "priceDate" date,
    capabilities jsonb NOT NULL,
    origin text NOT NULL,
    note text NOT NULL,
    "savedById" uuid,
    "startedFromId" uuid,
    "contentHash" text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public."ModelSync" (
    id integer DEFAULT 1 NOT NULL,
    "lastSyncedAt" timestamp(3) with time zone NOT NULL
);

CREATE TABLE public."PasswordLink" (
    "accountId" uuid NOT NULL,
    "tokenHash" text NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL
);

CREATE TABLE public."PlatformModelCall" (
    id uuid NOT NULL,
    "projectId" uuid,
    "modelEntryId" uuid NOT NULL,
    purpose public."ModelCallPurpose" NOT NULL,
    "modelAskedFor" text NOT NULL,
    "realModel" text,
    "inputTokens" integer,
    "outputTokens" integer,
    "costUsd" numeric(65,30),
    "durationMs" integer NOT NULL,
    "rateLimitWaitMs" integer NOT NULL,
    retries integer NOT NULL,
    ending public."ModelCallEnding" NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "workId" uuid,
    "trialId" uuid
);

CREATE TABLE public."Project" (
    id uuid NOT NULL,
    name text NOT NULL,
    "createdById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    "experimentDefaults" jsonb,
    "startingMode" text DEFAULT 'ai_and_human'::text NOT NULL,
    "incompleteReview" text DEFAULT 'block'::text NOT NULL,
    demo boolean DEFAULT false NOT NULL
);

CREATE TABLE public."ProjectBudget" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    "amountUsd" numeric(65,30),
    "savedBy" uuid NOT NULL,
    "savedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public."ProjectRole" (
    "accountId" uuid NOT NULL,
    "projectId" uuid NOT NULL,
    role text NOT NULL
);

CREATE TABLE public."ProxyLink" (
    id integer DEFAULT 1 NOT NULL,
    address text,
    "encryptedKey" text,
    "savedAt" timestamp(3) with time zone NOT NULL,
    limits jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT "ProxyLink_credentials" CHECK (((address IS NULL) = ("encryptedKey" IS NULL)))
);

CREATE TABLE public."ReportDecision" (
    id uuid NOT NULL,
    "experimentId" uuid NOT NULL,
    number integer NOT NULL,
    decision text NOT NULL,
    reason text NOT NULL,
    "accountId" uuid NOT NULL,
    name text NOT NULL,
    at timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "ReportDecision_decision_check" CHECK ((decision = ANY (ARRAY['keep'::text, 'drop'::text, 'more_evidence'::text])))
);

CREATE TABLE public."ReportDraft" (
    "experimentId" uuid NOT NULL,
    text jsonb NOT NULL
);

CREATE TABLE public."ReportVersion" (
    "experimentId" uuid NOT NULL,
    number integer NOT NULL,
    "publishedById" uuid NOT NULL,
    "publishedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    snapshot json NOT NULL
);

CREATE TABLE public."RevisedResults" (
    id uuid NOT NULL,
    "experimentId" uuid NOT NULL,
    "scoreNumber" integer NOT NULL,
    "diagnosisId" uuid NOT NULL,
    at timestamp(3) with time zone DEFAULT now() NOT NULL,
    results json NOT NULL
);

CREATE TABLE public."RubricTest" (
    id uuid NOT NULL,
    "versionId" uuid NOT NULL,
    "modelEntryId" uuid NOT NULL,
    "replyIds" uuid[] NOT NULL,
    state text DEFAULT 'waiting'::text NOT NULL,
    results json DEFAULT '[]'::json NOT NULL,
    consistency jsonb,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    step integer,
    CONSTRAINT "RubricTest_step_check" CHECK ((step > 0))
);

CREATE TABLE public."Run" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    number integer NOT NULL,
    "experimentId" uuid NOT NULL,
    "configVersionId" uuid NOT NULL
);

CREATE TABLE public."RunEvent" (
    id uuid NOT NULL,
    "experimentId" uuid NOT NULL,
    at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    type public."RunEventType" NOT NULL,
    "byId" uuid,
    "trialId" uuid,
    reason text,
    model text,
    "lastedMs" integer,
    "pauseReason" public."PauseReason",
    change jsonb
);

CREATE TABLE public."SavedSetup" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    "ownerId" uuid NOT NULL,
    name text NOT NULL,
    plan jsonb NOT NULL,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    disabled boolean DEFAULT false NOT NULL
);

CREATE TABLE public."ScoreVersion" (
    id uuid NOT NULL,
    "experimentId" uuid NOT NULL,
    number integer NOT NULL,
    reason text NOT NULL,
    official boolean DEFAULT false NOT NULL,
    state text NOT NULL,
    changes jsonb NOT NULL,
    excluded jsonb NOT NULL,
    "judgeModelEntryId" uuid,
    "realModel" text,
    limitations text[] DEFAULT '{}'::text[] NOT NULL,
    results json,
    error text,
    "scoredAt" timestamp(3) with time zone
);

CREATE TABLE public."SeedMemory" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    name text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    disabled boolean DEFAULT false NOT NULL
);

CREATE TABLE public."SeedMemoryVersion" (
    id uuid NOT NULL,
    "seedMemoryId" uuid NOT NULL,
    number integer NOT NULL,
    note text NOT NULL,
    "savedById" uuid,
    "startedFromId" uuid,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "contentHash" text NOT NULL,
    text text NOT NULL
);

CREATE TABLE public."Session" (
    "tokenHash" text NOT NULL,
    "accountId" uuid NOT NULL,
    "passwordVersion" integer NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL
);

CREATE TABLE public."SignInTries" (
    "subjectHash" text NOT NULL,
    tries integer NOT NULL,
    "lastAt" timestamp(3) with time zone NOT NULL
);

CREATE TABLE public."Skill" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    name text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    disabled boolean DEFAULT false NOT NULL
);

CREATE TABLE public."SkillVersion" (
    id uuid NOT NULL,
    "skillId" uuid NOT NULL,
    number integer NOT NULL,
    note text NOT NULL,
    "savedById" uuid,
    "startedFromId" uuid,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "contentHash" text NOT NULL,
    description text NOT NULL,
    files jsonb NOT NULL
);

CREATE TABLE public."StatisticalCalibration" (
    "experimentId" uuid NOT NULL,
    state public."StatisticalCalibrationState" NOT NULL,
    request jsonb NOT NULL,
    result jsonb,
    "workedOutAt" timestamp(3) with time zone
);

CREATE TABLE public."SuggestionResponse" (
    "trialId" uuid NOT NULL,
    "suggestionId" text NOT NULL,
    "byId" uuid NOT NULL,
    at timestamp(3) with time zone DEFAULT now() NOT NULL,
    reason text,
    evidence jsonb NOT NULL
);

CREATE TABLE public."Task" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    name text NOT NULL,
    "createdById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "agentId" uuid,
    focus text NOT NULL,
    measures public."Measure" NOT NULL,
    "ownerId" uuid NOT NULL,
    key text NOT NULL,
    "reviewMode" text DEFAULT 'ai_and_human'::text NOT NULL,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    "taskSetId" uuid NOT NULL,
    disabled boolean DEFAULT false NOT NULL
);

CREATE TABLE public."TaskDraft" (
    "taskId" uuid NOT NULL,
    "accountId" uuid NOT NULL,
    "basedOnVersionId" uuid,
    content jsonb NOT NULL,
    source text NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL
);

CREATE TABLE public."TaskReview" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    "taskId" uuid NOT NULL,
    "versionId" uuid NOT NULL,
    "previousId" uuid,
    "authorId" uuid NOT NULL,
    "reviewerId" uuid,
    mode text NOT NULL,
    state text NOT NULL,
    outcome text,
    record json NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL
);

CREATE TABLE public."TaskSet" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    name text NOT NULL,
    "taskIds" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    "archivedAt" timestamp(3) with time zone,
    "archivedById" uuid,
    disabled boolean DEFAULT false NOT NULL
);

CREATE TABLE public."TaskSetVersion" (
    id uuid NOT NULL,
    "setId" uuid NOT NULL,
    number integer NOT NULL,
    note text NOT NULL,
    "taskVersionIds" uuid[] NOT NULL,
    "incompleteReviewIds" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "savedById" uuid,
    "startedFromId" uuid
);

CREATE TABLE public."TaskStep" (
    "taskVersionId" uuid NOT NULL,
    "position" integer NOT NULL,
    prompt text NOT NULL,
    session integer NOT NULL,
    "resetWorkspace" boolean NOT NULL,
    files jsonb NOT NULL,
    limits jsonb NOT NULL,
    weight double precision NOT NULL,
    required boolean NOT NULL,
    "stopOnFailure" boolean NOT NULL,
    reasoning text NOT NULL,
    answer jsonb NOT NULL,
    criteria jsonb NOT NULL,
    "passMark" double precision NOT NULL,
    scoring jsonb NOT NULL,
    checks jsonb NOT NULL
);

CREATE TABLE public."TaskValidation" (
    "versionId" uuid NOT NULL,
    state text DEFAULT 'waiting'::text NOT NULL,
    checks json DEFAULT '[]'::json NOT NULL
);

CREATE TABLE public."TaskVersion" (
    id uuid NOT NULL,
    "taskId" uuid NOT NULL,
    number integer NOT NULL,
    note text NOT NULL,
    question text NOT NULL,
    "startingFiles" jsonb NOT NULL,
    checks jsonb NOT NULL,
    "networkPolicy" public."NetworkPolicy" DEFAULT 'no_internet'::public."NetworkPolicy" NOT NULL,
    "allowedDomains" text[],
    "contentHash" text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "authorId" uuid NOT NULL,
    source text DEFAULT 'written'::text NOT NULL,
    sessions jsonb NOT NULL,
    limits jsonb DEFAULT '{"steps": null, "minutes": null, "memoryGb": null}'::jsonb NOT NULL,
    reasoning text DEFAULT ''::text NOT NULL,
    answer jsonb DEFAULT '{"files": [], "badReplies": [], "finalAnswer": null, "goodReplies": [], "removedFiles": []}'::jsonb NOT NULL,
    criteria jsonb DEFAULT '[]'::jsonb NOT NULL,
    "passMark" double precision DEFAULT 80 NOT NULL,
    scoring jsonb DEFAULT '{"rule": "all_must_pass"}'::jsonb NOT NULL,
    "partHashes" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "savedById" uuid,
    "startedFromId" uuid,
    "overallPassMark" double precision DEFAULT 100 NOT NULL,
    "stepData" jsonb NOT NULL,
    "taskWeight" double precision DEFAULT 1 NOT NULL,
    CONSTRAINT steps_present CHECK (((jsonb_typeof("stepData") = 'array'::text) AND (jsonb_array_length("stepData") > 0)))
);

CREATE TABLE public."TaskVersionState" (
    "versionId" uuid NOT NULL,
    state text DEFAULT 'draft'::text NOT NULL,
    review jsonb,
    consistency jsonb
);

CREATE TABLE public."TestReply" (
    id uuid NOT NULL,
    "taskId" uuid NOT NULL,
    "trialId" uuid,
    reply text NOT NULL,
    good boolean NOT NULL,
    step integer,
    CONSTRAINT "TestReply_step_check" CHECK ((step > 0))
);

CREATE TABLE public."TraceEvent" (
    "attemptId" uuid NOT NULL,
    "position" integer NOT NULL,
    event json NOT NULL
);

CREATE TABLE public."Trial" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    "configVersionId" uuid NOT NULL,
    "taskVersionId" uuid NOT NULL,
    index integer NOT NULL,
    state public."TrialState" DEFAULT 'planned'::public."TrialState" NOT NULL,
    "createdById" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "networkPolicy" public."NetworkPolicy",
    "allowedDomains" text[],
    terms jsonb,
    place integer,
    "runId" uuid,
    "profileVersionId" uuid,
    "adapterEntryId" uuid,
    "modelEntryVersionId" uuid,
    "pairEntryId" uuid,
    "crossCheckId" uuid,
    "leftOut" jsonb DEFAULT '[]'::jsonb NOT NULL,
    pilot boolean DEFAULT false NOT NULL,
    CONSTRAINT "Trial_check" CHECK ((("crossCheckId" IS NULL) OR ("runId" IS NULL))),
    CONSTRAINT pilot_no_run CHECK (((NOT pilot) OR ("runId" IS NULL)))
);

CREATE TABLE public."TrialScore" (
    "trialId" uuid NOT NULL,
    number integer NOT NULL,
    "taskVersionId" uuid NOT NULL,
    ending public."TrialResult" NOT NULL,
    reason text,
    grade json,
    "judgeModelEntryId" uuid,
    "realModel" text,
    "scoreVersionId" uuid
);

CREATE TABLE public."VersionDraft" (
    id uuid NOT NULL,
    "projectId" uuid NOT NULL,
    "accountId" uuid NOT NULL,
    kind text NOT NULL,
    "itemId" uuid NOT NULL,
    "basedOnVersionId" uuid NOT NULL,
    content jsonb NOT NULL
);

CREATE VIEW public.config_profile_versions AS
 SELECT c.id AS "configId",
    c."projectId",
    c."archivedAt",
    c.name,
    p.id AS "profileVersionId",
    p."profileId"
   FROM (((public."Config" c
     JOIN public."ConfigVersion" v ON ((v."configId" = c.id)))
     CROSS JOIN LATERAL ( SELECT (v.settings #>> '{profiles,profileVersionId}'::text[]) AS id
        UNION ALL
         SELECT (entry.value ->> 'profileVersionId'::text)
           FROM jsonb_array_elements((v.settings #> '{profiles,versions}'::text[])) entry(value)) held)
     JOIN public."BehaviourProfileVersion" p ON ((p.id = (held.id)::uuid)));

CREATE VIEW public.platform_item_without_task_sets AS
 SELECT 'experiment'::text AS kind,
    "Experiment".id,
    "Experiment".name,
    "Experiment"."ownerId",
    "Experiment"."projectId",
    "Experiment"."archivedAt",
    "Experiment"."archivedById"
   FROM public."Experiment"
UNION ALL
 SELECT 'config'::text AS kind,
    c.id,
    c.name,
    c."ownerId",
    c."projectId",
    c."archivedAt",
    c."archivedById"
   FROM public."Config" c
  WHERE (NOT (EXISTS ( SELECT
           FROM public."ConfigVersion" v
          WHERE ((v."configId" = c.id) AND (v."modelConfigVersionId" IS NOT NULL)))))
UNION ALL
 SELECT 'profile'::text AS kind,
    "BehaviourProfile".id,
    "BehaviourProfile".name,
    "BehaviourProfile"."ownerId",
    "BehaviourProfile"."projectId",
    "BehaviourProfile"."archivedAt",
    "BehaviourProfile"."archivedById"
   FROM public."BehaviourProfile"
UNION ALL
 SELECT 'task'::text AS kind,
    "Task".id,
    "Task".name,
    "Task"."ownerId",
    "Task"."projectId",
    "Task"."archivedAt",
    "Task"."archivedById"
   FROM public."Task";

CREATE VIEW public.platform_item AS
 SELECT platform_item_without_task_sets.kind,
    platform_item_without_task_sets.id,
    platform_item_without_task_sets.name,
    platform_item_without_task_sets."ownerId",
    platform_item_without_task_sets."projectId",
    platform_item_without_task_sets."archivedAt",
    platform_item_without_task_sets."archivedById"
   FROM public.platform_item_without_task_sets
UNION ALL
 SELECT 'task_set'::text AS kind,
    s.id,
    s.name,
    p."createdById" AS "ownerId",
    s."projectId",
    s."archivedAt",
    s."archivedById"
   FROM (public."TaskSet" s
     JOIN public."Project" p ON ((s."projectId" = p.id)))
  WHERE (s.id <> s."projectId");

CREATE VIEW public.managed_item AS
 SELECT i.kind,
    i.id,
    i.name,
    i."ownerId",
    i."projectId",
    i."archivedAt",
    i."archivedById",
    COALESCE(t.disabled, s.disabled, false) AS disabled
   FROM ((public.platform_item i
     LEFT JOIN public."Task" t ON (((i.kind = 'task'::text) AND (i.id = t.id))))
     LEFT JOIN public."TaskSet" s ON (((i.kind = 'task_set'::text) AND (i.id = s.id))))
UNION ALL
 SELECT 'model_config'::text AS kind,
    "ModelConfig".id,
    "ModelConfig".name,
    "ModelConfig"."ownerId",
    "ModelConfig"."projectId",
    "ModelConfig"."archivedAt",
    "ModelConfig"."archivedById",
    "ModelConfig".disabled
   FROM public."ModelConfig"
UNION ALL
 SELECT 'harness_config'::text AS kind,
    "HarnessConfig".id,
    "HarnessConfig".name,
    "HarnessConfig"."ownerId",
    "HarnessConfig"."projectId",
    "HarnessConfig"."archivedAt",
    "HarnessConfig"."archivedById",
    "HarnessConfig".disabled
   FROM public."HarnessConfig"
UNION ALL
 SELECT 'skill'::text AS kind,
    s.id,
    s.name,
    v."savedById" AS "ownerId",
    s."projectId",
    s."archivedAt",
    s."archivedById",
    s.disabled
   FROM (public."Skill" s
     LEFT JOIN public."SkillVersion" v ON (((v."skillId" = s.id) AND (v.number = 1))))
UNION ALL
 SELECT 'seed_memory'::text AS kind,
    s.id,
    s.name,
    v."savedById" AS "ownerId",
    s."projectId",
    s."archivedAt",
    s."archivedById",
    s.disabled
   FROM (public."SeedMemory" s
     LEFT JOIN public."SeedMemoryVersion" v ON (((v."seedMemoryId" = s.id) AND (v.number = 1))))
UNION ALL
 SELECT 'saved_setup'::text AS kind,
    "SavedSetup".id,
    "SavedSetup".name,
    "SavedSetup"."ownerId",
    "SavedSetup"."projectId",
    "SavedSetup"."archivedAt",
    "SavedSetup"."archivedById",
    "SavedSetup".disabled
   FROM public."SavedSetup"
UNION ALL
 SELECT 'deployment'::text AS kind,
    d.id,
    d.name,
    ( SELECT "DeploymentChange"."changedById"
           FROM public."DeploymentChange"
          WHERE (("DeploymentChange"."deploymentId" = d.id) AND ("DeploymentChange".action = 'created'::text))
          ORDER BY "DeploymentChange".id
         LIMIT 1) AS "ownerId",
    d."projectId",
    d."archivedAt",
    d."archivedById",
    (NOT d.enabled) AS disabled
   FROM public."Deployment" d;

ALTER TABLE ONLY public."AddedReply" ALTER COLUMN number SET DEFAULT nextval('public."AddedReply_number_seq"'::regclass);

ALTER TABLE ONLY public."DeploymentChange" ALTER COLUMN id SET DEFAULT nextval('public."DeploymentChange_id_seq"'::regclass);

ALTER TABLE ONLY public."LiveConfig" ALTER COLUMN id SET DEFAULT nextval('public."LiveConfig_id_seq"'::regclass);

ALTER TABLE ONLY public."AccessRequest"
    ADD CONSTRAINT "AccessRequest_pkey" PRIMARY KEY (key);

ALTER TABLE ONLY public."AccountSettings"
    ADD CONSTRAINT "AccountSettings_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."Account"
    ADD CONSTRAINT "Account_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ActivityEntry"
    ADD CONSTRAINT "ActivityEntry_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."AddedReply"
    ADD CONSTRAINT "AddedReply_number_key" UNIQUE (number);

ALTER TABLE ONLY public."AddedReply"
    ADD CONSTRAINT "AddedReply_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."AddedReply"
    ADD CONSTRAINT "AddedReply_trialId_key" UNIQUE ("trialId");

ALTER TABLE ONLY public."Agent"
    ADD CONSTRAINT "Agent_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ApiKey"
    ADD CONSTRAINT "ApiKey_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ApiLimits"
    ADD CONSTRAINT "ApiLimits_pkey" PRIMARY KEY ("agentId");

ALTER TABLE ONLY public."Attempt"
    ADD CONSTRAINT "Attempt_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."BehaviourProfileVersion"
    ADD CONSTRAINT "BehaviourProfileVersion_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."BehaviourProfile"
    ADD CONSTRAINT "BehaviourProfile_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."BudgetAlert"
    ADD CONSTRAINT "BudgetAlert_pkey" PRIMARY KEY ("projectId", month);

ALTER TABLE ONLY public."CalibrationLabel"
    ADD CONSTRAINT "CalibrationLabel_pkey" PRIMARY KEY (number);

ALTER TABLE ONLY public."CapabilityEntry"
    ADD CONSTRAINT "CapabilityEntry_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."CapabilityTest"
    ADD CONSTRAINT "CapabilityTest_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ChatModelCall"
    ADD CONSTRAINT "ChatModelCall_pkey" PRIMARY KEY ("replyId", "position");

ALTER TABLE ONLY public."ChatReply"
    ADD CONSTRAINT "ChatReply_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ChatSession"
    ADD CONSTRAINT "ChatSession_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ChatTraceEvent"
    ADD CONSTRAINT "ChatTraceEvent_pkey" PRIMARY KEY ("replyId", "position");

ALTER TABLE ONLY public."Chat"
    ADD CONSTRAINT "Chat_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ConfigVersion"
    ADD CONSTRAINT "ConfigVersion_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."Config"
    ADD CONSTRAINT "Config_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."CrossCheckEstimate"
    ADD CONSTRAINT "CrossCheckEstimate_pkey" PRIMARY KEY ("trialId", "byId");

ALTER TABLE ONLY public."CrossCheck"
    ADD CONSTRAINT "CrossCheck_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."CustomRole"
    ADD CONSTRAINT "CustomRole_name_key" UNIQUE (name);

ALTER TABLE ONLY public."CustomRole"
    ADD CONSTRAINT "CustomRole_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."DeletedSpend"
    ADD CONSTRAINT "DeletedSpend_pkey" PRIMARY KEY ("projectId", month, purpose);

ALTER TABLE ONLY public."DemoPage"
    ADD CONSTRAINT "DemoPage_pkey" PRIMARY KEY (path);

ALTER TABLE ONLY public."DeploymentChange"
    ADD CONSTRAINT "DeploymentChange_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."Deployment"
    ADD CONSTRAINT "Deployment_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."Diagnosis"
    ADD CONSTRAINT "Diagnosis_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."Diagnosis"
    ADD CONSTRAINT "Diagnosis_trialId_number_key" UNIQUE ("trialId", number);

ALTER TABLE ONLY public."EmailOptOut"
    ADD CONSTRAINT "EmailOptOut_pkey" PRIMARY KEY ("accountId", kind);

ALTER TABLE ONLY public."Email"
    ADD CONSTRAINT "Email_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ExperimentLimitsVersion"
    ADD CONSTRAINT "ExperimentLimitsVersion_pkey" PRIMARY KEY (number);

ALTER TABLE ONLY public."ExperimentResults"
    ADD CONSTRAINT "ExperimentResults_pkey" PRIMARY KEY ("experimentId");

ALTER TABLE ONLY public."Experiment"
    ADD CONSTRAINT "Experiment_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."FailureLabel"
    ADD CONSTRAINT "FailureLabel_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."HarnessBuildStatus"
    ADD CONSTRAINT "HarnessBuildStatus_pkey" PRIMARY KEY ("harnessBuildId");

ALTER TABLE ONLY public."HarnessBuild"
    ADD CONSTRAINT "HarnessBuild_name_number_key" UNIQUE (name, number);

ALTER TABLE ONLY public."HarnessBuild"
    ADD CONSTRAINT "HarnessBuild_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."HarnessConfigVersion"
    ADD CONSTRAINT "HarnessConfigVersion_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."HarnessConfig"
    ADD CONSTRAINT "HarnessConfig_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."InvitationLink"
    ADD CONSTRAINT "InvitationLink_pkey" PRIMARY KEY ("tokenHash");

ALTER TABLE ONLY public."Invitation"
    ADD CONSTRAINT "Invitation_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."JudgeCalibration"
    ADD CONSTRAINT "JudgeCalibration_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."LegacyDeploymentProfile"
    ADD CONSTRAINT "LegacyDeploymentProfile_pkey" PRIMARY KEY ("deploymentId", "configVersionId");

ALTER TABLE ONLY public."LiveConfig"
    ADD CONSTRAINT "LiveConfig_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."MailServer"
    ADD CONSTRAINT "MailServer_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ModelAssignment"
    ADD CONSTRAINT "ModelAssignment_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ModelCall"
    ADD CONSTRAINT "ModelCall_pkey" PRIMARY KEY ("attemptId", "position");

ALTER TABLE ONLY public."ModelConfigVersion"
    ADD CONSTRAINT "ModelConfigVersion_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ModelConfig"
    ADD CONSTRAINT "ModelConfig_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ModelEntryVersion"
    ADD CONSTRAINT "ModelEntryVersion_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ModelEntry"
    ADD CONSTRAINT "ModelEntry_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ModelSync"
    ADD CONSTRAINT "ModelSync_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."PasswordLink"
    ADD CONSTRAINT "PasswordLink_pkey" PRIMARY KEY ("accountId");

ALTER TABLE ONLY public."PlatformModelCall"
    ADD CONSTRAINT "PlatformModelCall_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ProjectBudget"
    ADD CONSTRAINT "ProjectBudget_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ProjectRole"
    ADD CONSTRAINT "ProjectRole_pkey" PRIMARY KEY ("accountId", "projectId", role);

ALTER TABLE ONLY public."Project"
    ADD CONSTRAINT "Project_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ProxyLink"
    ADD CONSTRAINT "ProxyLink_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ReportDecision"
    ADD CONSTRAINT "ReportDecision_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ReportDraft"
    ADD CONSTRAINT "ReportDraft_pkey" PRIMARY KEY ("experimentId");

ALTER TABLE ONLY public."ReportVersion"
    ADD CONSTRAINT "ReportVersion_pkey" PRIMARY KEY ("experimentId", number);

ALTER TABLE ONLY public."RevisedResults"
    ADD CONSTRAINT "RevisedResults_experimentId_scoreNumber_diagnosisId_key" UNIQUE ("experimentId", "scoreNumber", "diagnosisId");

ALTER TABLE ONLY public."RevisedResults"
    ADD CONSTRAINT "RevisedResults_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."RubricTest"
    ADD CONSTRAINT "RubricTest_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."RunEvent"
    ADD CONSTRAINT "RunEvent_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."Run"
    ADD CONSTRAINT "Run_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."SavedSetup"
    ADD CONSTRAINT "SavedSetup_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."ScoreVersion"
    ADD CONSTRAINT "ScoreVersion_experimentId_number_key" UNIQUE ("experimentId", number);

ALTER TABLE ONLY public."ScoreVersion"
    ADD CONSTRAINT "ScoreVersion_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."SeedMemoryVersion"
    ADD CONSTRAINT "SeedMemoryVersion_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."SeedMemory"
    ADD CONSTRAINT "SeedMemory_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."Session"
    ADD CONSTRAINT "Session_pkey" PRIMARY KEY ("tokenHash");

ALTER TABLE ONLY public."SignInTries"
    ADD CONSTRAINT "SignInTries_pkey" PRIMARY KEY ("subjectHash");

ALTER TABLE ONLY public."SkillVersion"
    ADD CONSTRAINT "SkillVersion_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."Skill"
    ADD CONSTRAINT "Skill_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."StatisticalCalibration"
    ADD CONSTRAINT "StatisticalCalibration_pkey" PRIMARY KEY ("experimentId");

ALTER TABLE ONLY public."SuggestionResponse"
    ADD CONSTRAINT "SuggestionResponse_pkey" PRIMARY KEY ("trialId", "suggestionId");

ALTER TABLE ONLY public."TaskDraft"
    ADD CONSTRAINT "TaskDraft_id_key" UNIQUE (id);

ALTER TABLE ONLY public."TaskDraft"
    ADD CONSTRAINT "TaskDraft_pkey" PRIMARY KEY ("taskId", "accountId");

ALTER TABLE ONLY public."TaskReview"
    ADD CONSTRAINT "TaskReview_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."TaskSetVersion"
    ADD CONSTRAINT "TaskSetVersion_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."TaskSetVersion"
    ADD CONSTRAINT "TaskSetVersion_setId_number_key" UNIQUE ("setId", number);

ALTER TABLE ONLY public."TaskSet"
    ADD CONSTRAINT "TaskSet_id_projectId_key" UNIQUE (id, "projectId");

ALTER TABLE ONLY public."TaskSet"
    ADD CONSTRAINT "TaskSet_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."TaskSet"
    ADD CONSTRAINT "TaskSet_projectId_name_key" UNIQUE ("projectId", name);

ALTER TABLE ONLY public."TaskStep"
    ADD CONSTRAINT "TaskStep_pkey" PRIMARY KEY ("taskVersionId", "position");

ALTER TABLE ONLY public."TaskValidation"
    ADD CONSTRAINT "TaskValidation_pkey" PRIMARY KEY ("versionId");

ALTER TABLE ONLY public."TaskVersionState"
    ADD CONSTRAINT "TaskVersionState_pkey" PRIMARY KEY ("versionId");

ALTER TABLE ONLY public."TaskVersion"
    ADD CONSTRAINT "TaskVersion_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."Task"
    ADD CONSTRAINT "Task_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."Task"
    ADD CONSTRAINT "Task_taskSetId_key_key" UNIQUE ("taskSetId", key);

ALTER TABLE ONLY public."TestReply"
    ADD CONSTRAINT "TestReply_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."TraceEvent"
    ADD CONSTRAINT "TraceEvent_pkey" PRIMARY KEY ("attemptId", "position");

ALTER TABLE ONLY public."TrialScore"
    ADD CONSTRAINT "TrialScore_pkey" PRIMARY KEY ("trialId", number);

ALTER TABLE ONLY public."Trial"
    ADD CONSTRAINT "Trial_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."VersionDraft"
    ADD CONSTRAINT "VersionDraft_pkey" PRIMARY KEY (id);

ALTER TABLE ONLY public."VersionDraft"
    ADD CONSTRAINT "VersionDraft_projectId_accountId_kind_itemId_key" UNIQUE ("projectId", "accountId", kind, "itemId");

ALTER TABLE public."PlatformModelCall"
    ADD CONSTRAINT call_has_project CHECK (("projectId" IS NOT NULL)) NOT VALID;

CREATE UNIQUE INDEX "Account_confirmationHash_key" ON public."Account" USING btree ("confirmationHash");

CREATE UNIQUE INDEX "Account_email_key" ON public."Account" USING btree (email);

CREATE INDEX "ActivityEntry_at_id_idx" ON public."ActivityEntry" USING btree (at, id);

CREATE UNIQUE INDEX "Agent_id_projectId_key" ON public."Agent" USING btree (id, "projectId");

CREATE UNIQUE INDEX "Agent_projectId_name_key" ON public."Agent" USING btree ("projectId", name);

CREATE UNIQUE INDEX "Agent_projectId_slug_key" ON public."Agent" USING btree ("projectId", slug);

CREATE INDEX "ApiKey_deploymentId_idx" ON public."ApiKey" USING btree ("deploymentId");

CREATE UNIQUE INDEX "ApiKey_hash_key" ON public."ApiKey" USING btree (hash);

CREATE UNIQUE INDEX "Attempt_trialId_number_key" ON public."Attempt" USING btree ("trialId", number);

CREATE UNIQUE INDEX "BehaviourProfileVersion_profileId_number_key" ON public."BehaviourProfileVersion" USING btree ("profileId", number);

CREATE UNIQUE INDEX "BehaviourProfile_id_projectId_key" ON public."BehaviourProfile" USING btree (id, "projectId");

CREATE INDEX "BehaviourProfile_projectId_idx" ON public."BehaviourProfile" USING btree ("projectId");

CREATE UNIQUE INDEX "CapabilityEntry_kind_name_number_key" ON public."CapabilityEntry" USING btree (kind, name, number);

CREATE INDEX "CapabilityTest_versionId_idx" ON public."CapabilityTest" USING btree ("versionId");

CREATE INDEX "ChatReply_agentId_createdAt_idx" ON public."ChatReply" USING btree ("agentId", "createdAt");

CREATE UNIQUE INDEX "ChatReply_sessionId_number_key" ON public."ChatReply" USING btree ("sessionId", number);

CREATE UNIQUE INDEX "ChatSession_chatId_number_key" ON public."ChatSession" USING btree ("chatId", number);

CREATE INDEX "Chat_agentId_createdAt_idx" ON public."Chat" USING btree ("agentId", "createdAt");

CREATE INDEX "Chat_deploymentId_idx" ON public."Chat" USING btree ("deploymentId");

CREATE INDEX "Chat_state_idx" ON public."Chat" USING btree (state);

CREATE UNIQUE INDEX "ConfigVersion_configId_number_key" ON public."ConfigVersion" USING btree ("configId", number);

CREATE INDEX "ConfigVersion_harnessConfigVersionId_idx" ON public."ConfigVersion" USING btree ("harnessConfigVersionId");

CREATE INDEX "ConfigVersion_modelConfigVersionId_idx" ON public."ConfigVersion" USING btree ("modelConfigVersionId");

CREATE INDEX "Config_projectId_idx" ON public."Config" USING btree ("projectId");

CREATE UNIQUE INDEX "Config_projectId_slug_key" ON public."Config" USING btree ("projectId", slug);

CREATE INDEX "DeploymentChange_deploymentId_id_idx" ON public."DeploymentChange" USING btree ("deploymentId", id);

CREATE UNIQUE INDEX "DeploymentChange_deploymentId_legacyLiveConfigId_key" ON public."DeploymentChange" USING btree ("deploymentId", "legacyLiveConfigId");

CREATE UNIQUE INDEX "Deployment_legacyAgentId_channel_key" ON public."Deployment" USING btree ("legacyAgentId", channel);

CREATE UNIQUE INDEX "Deployment_projectId_channel_name_key" ON public."Deployment" USING btree ("projectId", channel, name);

CREATE UNIQUE INDEX "Deployment_projectId_channel_slug_key" ON public."Deployment" USING btree ("projectId", channel, slug);

CREATE INDEX "Email_state_nextAt_idx" ON public."Email" USING btree (state, "nextAt");

CREATE INDEX "Experiment_projectId_idx" ON public."Experiment" USING btree ("projectId");

CREATE INDEX "Experiment_repeatedFromId_idx" ON public."Experiment" USING btree ("repeatedFromId");

CREATE INDEX "FailureLabel_trialId_at_idx" ON public."FailureLabel" USING btree ("trialId", at);

CREATE UNIQUE INDEX "HarnessBuild_name_version_key" ON public."HarnessBuild" USING btree (name, version);

CREATE UNIQUE INDEX "HarnessConfigVersion_configId_number_key" ON public."HarnessConfigVersion" USING btree ("configId", number);

CREATE INDEX "HarnessConfigVersion_harnessBuildId_idx" ON public."HarnessConfigVersion" USING btree ("harnessBuildId");

CREATE INDEX "HarnessConfig_projectId_idx" ON public."HarnessConfig" USING btree ("projectId");

CREATE INDEX "JudgeCalibration_modelEntryId_createdAt_idx" ON public."JudgeCalibration" USING btree ("modelEntryId", "createdAt");

CREATE INDEX "LiveConfig_agentId_id_idx" ON public."LiveConfig" USING btree ("agentId", id);

CREATE INDEX "ModelAssignment_job_createdAt_idx" ON public."ModelAssignment" USING btree (job, "createdAt");

CREATE UNIQUE INDEX "ModelConfigVersion_configId_number_key" ON public."ModelConfigVersion" USING btree ("configId", number);

CREATE INDEX "ModelConfigVersion_modelEntryVersionId_idx" ON public."ModelConfigVersion" USING btree ("modelEntryVersionId");

CREATE INDEX "ModelConfig_projectId_idx" ON public."ModelConfig" USING btree ("projectId");

CREATE UNIQUE INDEX "ModelEntryVersion_modelEntryId_number_key" ON public."ModelEntryVersion" USING btree ("modelEntryId", number);

CREATE UNIQUE INDEX "ModelEntry_currentVersionId_key" ON public."ModelEntry" USING btree ("currentVersionId");

CREATE UNIQUE INDEX "ModelEntry_name_key" ON public."ModelEntry" USING btree (name);

CREATE UNIQUE INDEX "PasswordLink_tokenHash_key" ON public."PasswordLink" USING btree ("tokenHash");

CREATE INDEX "PlatformModelCall_projectId_purpose_idx" ON public."PlatformModelCall" USING btree ("projectId", purpose);

CREATE INDEX "PlatformModelCall_workId_idx" ON public."PlatformModelCall" USING btree ("workId");

CREATE INDEX "ProjectBudget_projectId_savedAt_idx" ON public."ProjectBudget" USING btree ("projectId", "savedAt");

CREATE INDEX "ProjectRole_projectId_idx" ON public."ProjectRole" USING btree ("projectId");

CREATE UNIQUE INDEX "Project_name_key" ON public."Project" USING btree (name);

CREATE INDEX "ReportDecision_experimentId_number_at_idx" ON public."ReportDecision" USING btree ("experimentId", number, at);

CREATE INDEX "RubricTest_versionId_idx" ON public."RubricTest" USING btree ("versionId");

CREATE INDEX "RunEvent_experimentId_at_idx" ON public."RunEvent" USING btree ("experimentId", at);

CREATE UNIQUE INDEX "Run_experimentId_configVersionId_key" ON public."Run" USING btree ("experimentId", "configVersionId");

CREATE UNIQUE INDEX "Run_projectId_number_key" ON public."Run" USING btree ("projectId", number);

CREATE UNIQUE INDEX "SavedSetup_projectId_name_key" ON public."SavedSetup" USING btree ("projectId", name);

CREATE UNIQUE INDEX "SeedMemoryVersion_seedMemoryId_number_key" ON public."SeedMemoryVersion" USING btree ("seedMemoryId", number);

CREATE INDEX "SeedMemory_projectId_idx" ON public."SeedMemory" USING btree ("projectId");

CREATE INDEX "Session_accountId_idx" ON public."Session" USING btree ("accountId");

CREATE UNIQUE INDEX "SkillVersion_skillId_number_key" ON public."SkillVersion" USING btree ("skillId", number);

CREATE INDEX "Skill_projectId_idx" ON public."Skill" USING btree ("projectId");

CREATE INDEX "StatisticalCalibration_state_idx" ON public."StatisticalCalibration" USING btree (state);

CREATE INDEX "TaskReview_projectId_state_idx" ON public."TaskReview" USING btree ("projectId", state);

CREATE INDEX "TaskReview_versionId_idx" ON public."TaskReview" USING btree ("versionId");

CREATE UNIQUE INDEX "TaskVersion_taskId_number_key" ON public."TaskVersion" USING btree ("taskId", number);

CREATE INDEX "Task_agentId_idx" ON public."Task" USING btree ("agentId");

CREATE INDEX "Task_projectId_idx" ON public."Task" USING btree ("projectId");

CREATE INDEX "TestReply_taskId_idx" ON public."TestReply" USING btree ("taskId");

CREATE UNIQUE INDEX "TestReply_task_pilot_key" ON public."TestReply" USING btree ("trialId") WHERE (step IS NULL);

CREATE UNIQUE INDEX "TestReply_trialId_step_key" ON public."TestReply" USING btree ("trialId", step);

CREATE INDEX "Trial_projectId_idx" ON public."Trial" USING btree ("projectId");

CREATE UNIQUE INDEX "Trial_runId_configVersionId_taskVersionId_index_key" ON public."Trial" USING btree ("runId", "configVersionId", "taskVersionId", index) NULLS NOT DISTINCT;

CREATE INDEX "Trial_state_idx" ON public."Trial" USING btree (state);

CREATE UNIQUE INDEX one_demo ON public."Project" USING btree (demo) WHERE demo;

CREATE UNIQUE INDEX one_official ON public."ScoreVersion" USING btree ("experimentId") WHERE official;

CREATE UNIQUE INDEX one_rule ON public."FailureLabel" USING btree ("trialId") WHERE (source = 'rule'::text);

CREATE TRIGGER activity_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public."ActivityEntry" FOR EACH STATEMENT EXECUTE FUNCTION public.protect_activity();

CREATE TRIGGER default_task_set BEFORE INSERT ON public."Task" FOR EACH ROW WHEN ((new."taskSetId" IS NULL)) EXECUTE FUNCTION public.default_task_set();

CREATE TRIGGER first_task_set AFTER INSERT ON public."Project" FOR EACH ROW EXECUTE FUNCTION public.first_task_set();

CREATE TRIGGER index_steps AFTER INSERT ON public."TaskVersion" FOR EACH ROW EXECUTE FUNCTION public.index_task_steps();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."AddedReply" FOR EACH ROW WHEN ((old.state = 'labelled'::text)) EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."BehaviourProfileVersion" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."BudgetAlert" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."CalibrationLabel" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."CapabilityEntry" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."CapabilityTest" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."ConfigVersion" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."DemoPage" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."DeploymentChange" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."Diagnosis" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."ExperimentLimitsVersion" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."FailureLabel" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."HarnessBuild" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."HarnessConfigVersion" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."LiveConfig" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."ModelAssignment" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."ModelConfigVersion" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."ModelEntryVersion" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."PlatformModelCall" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."ProjectBudget" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."ReportDecision" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."ReportVersion" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."RevisedResults" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."SeedMemoryVersion" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."SkillVersion" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."SuggestionResponse" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."TaskSetVersion" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE INSERT OR DELETE OR UPDATE ON public."TaskStep" FOR EACH ROW WHEN ((pg_trigger_depth() = 0)) EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER insert_only BEFORE DELETE OR UPDATE ON public."TaskVersion" FOR EACH ROW EXECUTE FUNCTION public.refuse_change();

CREATE TRIGGER join_task_set AFTER INSERT ON public."Task" FOR EACH ROW EXECUTE FUNCTION public.join_task_set();

CREATE TRIGGER slug BEFORE INSERT OR UPDATE OF slug ON public."Agent" FOR EACH ROW EXECUTE FUNCTION public.assign_slug();

CREATE TRIGGER slug BEFORE INSERT OR UPDATE OF slug ON public."Config" FOR EACH ROW EXECUTE FUNCTION public.assign_slug();

CREATE TRIGGER slug BEFORE INSERT ON public."Deployment" FOR EACH ROW WHEN ((new."legacyAgentId" IS NULL)) EXECUTE FUNCTION public.assign_slug();

ALTER TABLE ONLY public."AddedReply"
    ADD CONSTRAINT "AddedReply_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."AddedReply"
    ADD CONSTRAINT "AddedReply_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES public."Trial"(id);

ALTER TABLE ONLY public."Agent"
    ADD CONSTRAINT "Agent_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."Agent"
    ADD CONSTRAINT "Agent_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Agent"
    ADD CONSTRAINT "Agent_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Agent"
    ADD CONSTRAINT "Agent_profileId_projectId_fkey" FOREIGN KEY ("profileId", "projectId") REFERENCES public."BehaviourProfile"(id, "projectId") ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Agent"
    ADD CONSTRAINT "Agent_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ApiKey"
    ADD CONSTRAINT "ApiKey_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES public."Deployment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Attempt"
    ADD CONSTRAINT "Attempt_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES public."Trial"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."BehaviourProfileVersion"
    ADD CONSTRAINT "BehaviourProfileVersion_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES public."BehaviourProfile"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."BehaviourProfileVersion"
    ADD CONSTRAINT "BehaviourProfileVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."BehaviourProfileVersion"
    ADD CONSTRAINT "BehaviourProfileVersion_seedMemoryVersionId_fkey" FOREIGN KEY ("seedMemoryVersionId") REFERENCES public."SeedMemoryVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."BehaviourProfileVersion"
    ADD CONSTRAINT "BehaviourProfileVersion_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES public."BehaviourProfileVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."BehaviourProfile"
    ADD CONSTRAINT "BehaviourProfile_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."BehaviourProfile"
    ADD CONSTRAINT "BehaviourProfile_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."BehaviourProfile"
    ADD CONSTRAINT "BehaviourProfile_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."BehaviourProfile"
    ADD CONSTRAINT "BehaviourProfile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."BudgetAlert"
    ADD CONSTRAINT "BudgetAlert_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."CalibrationLabel"
    ADD CONSTRAINT "CalibrationLabel_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."CapabilityEntry"
    ADD CONSTRAINT "CapabilityEntry_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."CapabilityTest"
    ADD CONSTRAINT "CapabilityTest_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."CapabilityTest"
    ADD CONSTRAINT "CapabilityTest_testedById_fkey" FOREIGN KEY ("testedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."CapabilityTest"
    ADD CONSTRAINT "CapabilityTest_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES public."ModelEntryVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ChatModelCall"
    ADD CONSTRAINT "ChatModelCall_replyId_fkey" FOREIGN KEY ("replyId") REFERENCES public."ChatReply"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ChatModelCall"
    ADD CONSTRAINT "ChatModelCall_replyId_position_fkey" FOREIGN KEY ("replyId", "position") REFERENCES public."ChatTraceEvent"("replyId", "position");

ALTER TABLE ONLY public."ChatReply"
    ADD CONSTRAINT "ChatReply_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES public."ChatSession"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ChatSession"
    ADD CONSTRAINT "ChatSession_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES public."Chat"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ChatTraceEvent"
    ADD CONSTRAINT "ChatTraceEvent_replyId_fkey" FOREIGN KEY ("replyId") REFERENCES public."ChatReply"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Chat"
    ADD CONSTRAINT "Chat_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES public."Deployment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ConfigVersion"
    ADD CONSTRAINT "ConfigVersion_configId_fkey" FOREIGN KEY ("configId") REFERENCES public."Config"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ConfigVersion"
    ADD CONSTRAINT "ConfigVersion_harnessBuildId_fkey" FOREIGN KEY ("harnessBuildId") REFERENCES public."HarnessBuild"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ConfigVersion"
    ADD CONSTRAINT "ConfigVersion_harnessConfigVersionId_fkey" FOREIGN KEY ("harnessConfigVersionId") REFERENCES public."HarnessConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ConfigVersion"
    ADD CONSTRAINT "ConfigVersion_modelConfigVersionId_fkey" FOREIGN KEY ("modelConfigVersionId") REFERENCES public."ModelConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ConfigVersion"
    ADD CONSTRAINT "ConfigVersion_modelEntryId_fkey" FOREIGN KEY ("modelEntryId") REFERENCES public."ModelEntry"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ConfigVersion"
    ADD CONSTRAINT "ConfigVersion_modelEntryVersionId_fkey" FOREIGN KEY ("modelEntryVersionId") REFERENCES public."ModelEntryVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ConfigVersion"
    ADD CONSTRAINT "ConfigVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."ConfigVersion"
    ADD CONSTRAINT "ConfigVersion_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES public."ConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Config"
    ADD CONSTRAINT "Config_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."Config"
    ADD CONSTRAINT "Config_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Config"
    ADD CONSTRAINT "Config_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Config"
    ADD CONSTRAINT "Config_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."CrossCheckEstimate"
    ADD CONSTRAINT "CrossCheckEstimate_byId_fkey" FOREIGN KEY ("byId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."CrossCheckEstimate"
    ADD CONSTRAINT "CrossCheckEstimate_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES public."Trial"(id);

ALTER TABLE ONLY public."CrossCheck"
    ADD CONSTRAINT "CrossCheck_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."CrossCheck"
    ADD CONSTRAINT "CrossCheck_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES public."Trial"(id);

ALTER TABLE ONLY public."DeletedSpend"
    ADD CONSTRAINT "DeletedSpend_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id);

ALTER TABLE ONLY public."DeploymentChange"
    ADD CONSTRAINT "DeploymentChange_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."DeploymentChange"
    ADD CONSTRAINT "DeploymentChange_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES public."ConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."DeploymentChange"
    ADD CONSTRAINT "DeploymentChange_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES public."Deployment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Deployment"
    ADD CONSTRAINT "Deployment_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."Deployment"
    ADD CONSTRAINT "Deployment_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES public."ConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Deployment"
    ADD CONSTRAINT "Deployment_legacyAgentId_fkey" FOREIGN KEY ("legacyAgentId") REFERENCES public."ApiLimits"("agentId") ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Deployment"
    ADD CONSTRAINT "Deployment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Diagnosis"
    ADD CONSTRAINT "Diagnosis_byId_fkey" FOREIGN KEY ("byId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."Diagnosis"
    ADD CONSTRAINT "Diagnosis_crossCheckId_fkey" FOREIGN KEY ("crossCheckId") REFERENCES public."CrossCheck"(id);

ALTER TABLE ONLY public."Diagnosis"
    ADD CONSTRAINT "Diagnosis_taskVersionId_fkey" FOREIGN KEY ("taskVersionId") REFERENCES public."TaskVersion"(id);

ALTER TABLE ONLY public."Diagnosis"
    ADD CONSTRAINT "Diagnosis_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES public."Trial"(id);

ALTER TABLE ONLY public."Diagnosis"
    ADD CONSTRAINT "Diagnosis_trialId_suggestionId_fkey" FOREIGN KEY ("trialId", "suggestionId") REFERENCES public."SuggestionResponse"("trialId", "suggestionId");

ALTER TABLE ONLY public."EmailOptOut"
    ADD CONSTRAINT "EmailOptOut_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."Account"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public."ExperimentLimitsVersion"
    ADD CONSTRAINT "ExperimentLimitsVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ExperimentResults"
    ADD CONSTRAINT "ExperimentResults_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES public."Experiment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Experiment"
    ADD CONSTRAINT "Experiment_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."Experiment"
    ADD CONSTRAINT "Experiment_copiedFromId_fkey" FOREIGN KEY ("copiedFromId") REFERENCES public."Experiment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Experiment"
    ADD CONSTRAINT "Experiment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Experiment"
    ADD CONSTRAINT "Experiment_followsId_fkey" FOREIGN KEY ("followsId") REFERENCES public."Experiment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Experiment"
    ADD CONSTRAINT "Experiment_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Experiment"
    ADD CONSTRAINT "Experiment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Experiment"
    ADD CONSTRAINT "Experiment_repeatedFromId_fkey" FOREIGN KEY ("repeatedFromId") REFERENCES public."Experiment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."FailureLabel"
    ADD CONSTRAINT "FailureLabel_byId_fkey" FOREIGN KEY ("byId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."FailureLabel"
    ADD CONSTRAINT "FailureLabel_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES public."Trial"(id);

ALTER TABLE ONLY public."HarnessBuildStatus"
    ADD CONSTRAINT "HarnessBuildStatus_harnessBuildId_fkey" FOREIGN KEY ("harnessBuildId") REFERENCES public."HarnessBuild"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."HarnessConfigVersion"
    ADD CONSTRAINT "HarnessConfigVersion_configId_fkey" FOREIGN KEY ("configId") REFERENCES public."HarnessConfig"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."HarnessConfigVersion"
    ADD CONSTRAINT "HarnessConfigVersion_harnessBuildId_fkey" FOREIGN KEY ("harnessBuildId") REFERENCES public."HarnessBuild"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."HarnessConfigVersion"
    ADD CONSTRAINT "HarnessConfigVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."HarnessConfigVersion"
    ADD CONSTRAINT "HarnessConfigVersion_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES public."HarnessConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."HarnessConfig"
    ADD CONSTRAINT "HarnessConfig_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."HarnessConfig"
    ADD CONSTRAINT "HarnessConfig_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."HarnessConfig"
    ADD CONSTRAINT "HarnessConfig_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."InvitationLink"
    ADD CONSTRAINT "InvitationLink_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES public."Invitation"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."JudgeCalibration"
    ADD CONSTRAINT "JudgeCalibration_modelEntryId_fkey" FOREIGN KEY ("modelEntryId") REFERENCES public."ModelEntry"(id);

ALTER TABLE ONLY public."JudgeCalibration"
    ADD CONSTRAINT "JudgeCalibration_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."LegacyDeploymentProfile"
    ADD CONSTRAINT "LegacyDeploymentProfile_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES public."ConfigVersion"(id);

ALTER TABLE ONLY public."LegacyDeploymentProfile"
    ADD CONSTRAINT "LegacyDeploymentProfile_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES public."Deployment"(id);

ALTER TABLE ONLY public."LegacyDeploymentProfile"
    ADD CONSTRAINT "LegacyDeploymentProfile_profileVersionId_fkey" FOREIGN KEY ("profileVersionId") REFERENCES public."BehaviourProfileVersion"(id);

ALTER TABLE ONLY public."LiveConfig"
    ADD CONSTRAINT "LiveConfig_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES public."Agent"(id);

ALTER TABLE ONLY public."LiveConfig"
    ADD CONSTRAINT "LiveConfig_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."LiveConfig"
    ADD CONSTRAINT "LiveConfig_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES public."ConfigVersion"(id);

ALTER TABLE ONLY public."ModelAssignment"
    ADD CONSTRAINT "ModelAssignment_modelEntryId_fkey" FOREIGN KEY ("modelEntryId") REFERENCES public."ModelEntry"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelAssignment"
    ADD CONSTRAINT "ModelAssignment_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelCall"
    ADD CONSTRAINT "ModelCall_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES public."Attempt"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelCall"
    ADD CONSTRAINT "ModelCall_attemptId_position_fkey" FOREIGN KEY ("attemptId", "position") REFERENCES public."TraceEvent"("attemptId", "position") ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelConfigVersion"
    ADD CONSTRAINT "ModelConfigVersion_configId_fkey" FOREIGN KEY ("configId") REFERENCES public."ModelConfig"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelConfigVersion"
    ADD CONSTRAINT "ModelConfigVersion_modelEntryVersionId_fkey" FOREIGN KEY ("modelEntryVersionId") REFERENCES public."ModelEntryVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelConfigVersion"
    ADD CONSTRAINT "ModelConfigVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelConfigVersion"
    ADD CONSTRAINT "ModelConfigVersion_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES public."ModelConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelConfig"
    ADD CONSTRAINT "ModelConfig_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelConfig"
    ADD CONSTRAINT "ModelConfig_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelConfig"
    ADD CONSTRAINT "ModelConfig_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelEntryVersion"
    ADD CONSTRAINT "ModelEntryVersion_modelEntryId_fkey" FOREIGN KEY ("modelEntryId") REFERENCES public."ModelEntry"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ModelEntryVersion"
    ADD CONSTRAINT "ModelEntryVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."ModelEntry"
    ADD CONSTRAINT "ModelEntry_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES public."ModelEntryVersion"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."PasswordLink"
    ADD CONSTRAINT "PasswordLink_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."PlatformModelCall"
    ADD CONSTRAINT "PlatformModelCall_modelEntryId_fkey" FOREIGN KEY ("modelEntryId") REFERENCES public."ModelEntry"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."PlatformModelCall"
    ADD CONSTRAINT "PlatformModelCall_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."PlatformModelCall"
    ADD CONSTRAINT "PlatformModelCall_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES public."Trial"(id);

ALTER TABLE ONLY public."ProjectBudget"
    ADD CONSTRAINT "ProjectBudget_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ProjectBudget"
    ADD CONSTRAINT "ProjectBudget_savedBy_fkey" FOREIGN KEY ("savedBy") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ProjectRole"
    ADD CONSTRAINT "ProjectRole_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ProjectRole"
    ADD CONSTRAINT "ProjectRole_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Project"
    ADD CONSTRAINT "Project_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."Project"
    ADD CONSTRAINT "Project_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ReportDecision"
    ADD CONSTRAINT "ReportDecision_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."ReportDecision"
    ADD CONSTRAINT "ReportDecision_experimentId_number_fkey" FOREIGN KEY ("experimentId", number) REFERENCES public."ReportVersion"("experimentId", number);

ALTER TABLE ONLY public."ReportDraft"
    ADD CONSTRAINT "ReportDraft_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES public."Experiment"(id);

ALTER TABLE ONLY public."ReportVersion"
    ADD CONSTRAINT "ReportVersion_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES public."Experiment"(id);

ALTER TABLE ONLY public."ReportVersion"
    ADD CONSTRAINT "ReportVersion_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."RevisedResults"
    ADD CONSTRAINT "RevisedResults_diagnosisId_fkey" FOREIGN KEY ("diagnosisId") REFERENCES public."Diagnosis"(id);

ALTER TABLE ONLY public."RevisedResults"
    ADD CONSTRAINT "RevisedResults_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES public."Experiment"(id);

ALTER TABLE ONLY public."RubricTest"
    ADD CONSTRAINT "RubricTest_modelEntryId_fkey" FOREIGN KEY ("modelEntryId") REFERENCES public."ModelEntry"(id);

ALTER TABLE ONLY public."RubricTest"
    ADD CONSTRAINT "RubricTest_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES public."TaskVersion"(id);

ALTER TABLE ONLY public."RunEvent"
    ADD CONSTRAINT "RunEvent_byId_fkey" FOREIGN KEY ("byId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."RunEvent"
    ADD CONSTRAINT "RunEvent_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES public."Experiment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."RunEvent"
    ADD CONSTRAINT "RunEvent_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES public."Trial"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Run"
    ADD CONSTRAINT "Run_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES public."ConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Run"
    ADD CONSTRAINT "Run_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES public."Experiment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Run"
    ADD CONSTRAINT "Run_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."SavedSetup"
    ADD CONSTRAINT "SavedSetup_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."SavedSetup"
    ADD CONSTRAINT "SavedSetup_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."SavedSetup"
    ADD CONSTRAINT "SavedSetup_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."ScoreVersion"
    ADD CONSTRAINT "ScoreVersion_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES public."Experiment"(id);

ALTER TABLE ONLY public."ScoreVersion"
    ADD CONSTRAINT "ScoreVersion_judgeModelEntryId_fkey" FOREIGN KEY ("judgeModelEntryId") REFERENCES public."ModelEntry"(id);

ALTER TABLE ONLY public."SeedMemoryVersion"
    ADD CONSTRAINT "SeedMemoryVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."SeedMemoryVersion"
    ADD CONSTRAINT "SeedMemoryVersion_seedMemoryId_fkey" FOREIGN KEY ("seedMemoryId") REFERENCES public."SeedMemory"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."SeedMemoryVersion"
    ADD CONSTRAINT "SeedMemoryVersion_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES public."SeedMemoryVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."SeedMemory"
    ADD CONSTRAINT "SeedMemory_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Session"
    ADD CONSTRAINT "Session_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."SkillVersion"
    ADD CONSTRAINT "SkillVersion_savedById_fkey" FOREIGN KEY ("savedById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."SkillVersion"
    ADD CONSTRAINT "SkillVersion_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES public."Skill"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."SkillVersion"
    ADD CONSTRAINT "SkillVersion_startedFromId_fkey" FOREIGN KEY ("startedFromId") REFERENCES public."SkillVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Skill"
    ADD CONSTRAINT "Skill_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."StatisticalCalibration"
    ADD CONSTRAINT "StatisticalCalibration_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES public."Experiment"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."SuggestionResponse"
    ADD CONSTRAINT "SuggestionResponse_byId_fkey" FOREIGN KEY ("byId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."SuggestionResponse"
    ADD CONSTRAINT "SuggestionResponse_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES public."Trial"(id);

ALTER TABLE ONLY public."TaskDraft"
    ADD CONSTRAINT "TaskDraft_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."TaskDraft"
    ADD CONSTRAINT "TaskDraft_basedOnVersionId_fkey" FOREIGN KEY ("basedOnVersionId") REFERENCES public."TaskVersion"(id);

ALTER TABLE ONLY public."TaskDraft"
    ADD CONSTRAINT "TaskDraft_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES public."Task"(id);

ALTER TABLE ONLY public."TaskReview"
    ADD CONSTRAINT "TaskReview_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."TaskReview"
    ADD CONSTRAINT "TaskReview_previousId_fkey" FOREIGN KEY ("previousId") REFERENCES public."TaskVersion"(id);

ALTER TABLE ONLY public."TaskReview"
    ADD CONSTRAINT "TaskReview_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id);

ALTER TABLE ONLY public."TaskReview"
    ADD CONSTRAINT "TaskReview_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."TaskReview"
    ADD CONSTRAINT "TaskReview_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES public."Task"(id);

ALTER TABLE ONLY public."TaskReview"
    ADD CONSTRAINT "TaskReview_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES public."TaskVersion"(id);

ALTER TABLE ONLY public."TaskSetVersion"
    ADD CONSTRAINT "TaskSetVersion_setId_fkey" FOREIGN KEY ("setId") REFERENCES public."TaskSet"(id);

ALTER TABLE ONLY public."TaskSet"
    ADD CONSTRAINT "TaskSet_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."TaskSet"
    ADD CONSTRAINT "TaskSet_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id);

ALTER TABLE ONLY public."TaskStep"
    ADD CONSTRAINT "TaskStep_taskVersionId_fkey" FOREIGN KEY ("taskVersionId") REFERENCES public."TaskVersion"(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public."TaskValidation"
    ADD CONSTRAINT "TaskValidation_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES public."TaskVersion"(id);

ALTER TABLE ONLY public."TaskVersionState"
    ADD CONSTRAINT "TaskVersionState_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES public."TaskVersion"(id);

ALTER TABLE ONLY public."TaskVersion"
    ADD CONSTRAINT "TaskVersion_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."TaskVersion"
    ADD CONSTRAINT "TaskVersion_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES public."Task"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Task"
    ADD CONSTRAINT "Task_agentId_projectId_fkey" FOREIGN KEY ("agentId", "projectId") REFERENCES public."Agent"(id, "projectId") ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Task"
    ADD CONSTRAINT "Task_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."Task"
    ADD CONSTRAINT "Task_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Task"
    ADD CONSTRAINT "Task_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Task"
    ADD CONSTRAINT "Task_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Task"
    ADD CONSTRAINT "Task_taskSetId_projectId_fkey" FOREIGN KEY ("taskSetId", "projectId") REFERENCES public."TaskSet"(id, "projectId") ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."TestReply"
    ADD CONSTRAINT "TestReply_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES public."Task"(id);

ALTER TABLE ONLY public."TestReply"
    ADD CONSTRAINT "TestReply_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES public."Trial"(id);

ALTER TABLE ONLY public."TraceEvent"
    ADD CONSTRAINT "TraceEvent_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES public."Attempt"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."TrialScore"
    ADD CONSTRAINT "TrialScore_judgeModelEntryId_fkey" FOREIGN KEY ("judgeModelEntryId") REFERENCES public."ModelEntry"(id);

ALTER TABLE ONLY public."TrialScore"
    ADD CONSTRAINT "TrialScore_scoreVersionId_fkey" FOREIGN KEY ("scoreVersionId") REFERENCES public."ScoreVersion"(id);

ALTER TABLE ONLY public."TrialScore"
    ADD CONSTRAINT "TrialScore_taskVersionId_fkey" FOREIGN KEY ("taskVersionId") REFERENCES public."TaskVersion"(id);

ALTER TABLE ONLY public."TrialScore"
    ADD CONSTRAINT "TrialScore_trialId_fkey" FOREIGN KEY ("trialId") REFERENCES public."Trial"(id);

ALTER TABLE ONLY public."Trial"
    ADD CONSTRAINT "Trial_adapterEntryId_fkey" FOREIGN KEY ("adapterEntryId") REFERENCES public."CapabilityEntry"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."Trial"
    ADD CONSTRAINT "Trial_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES public."ConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Trial"
    ADD CONSTRAINT "Trial_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."Account"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Trial"
    ADD CONSTRAINT "Trial_crossCheckId_fkey" FOREIGN KEY ("crossCheckId") REFERENCES public."CrossCheck"(id);

ALTER TABLE ONLY public."Trial"
    ADD CONSTRAINT "Trial_modelEntryVersionId_fkey" FOREIGN KEY ("modelEntryVersionId") REFERENCES public."ModelEntryVersion"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."Trial"
    ADD CONSTRAINT "Trial_pairEntryId_fkey" FOREIGN KEY ("pairEntryId") REFERENCES public."CapabilityEntry"(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public."Trial"
    ADD CONSTRAINT "Trial_profileVersionId_fkey" FOREIGN KEY ("profileVersionId") REFERENCES public."BehaviourProfileVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Trial"
    ADD CONSTRAINT "Trial_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Trial"
    ADD CONSTRAINT "Trial_runId_fkey" FOREIGN KEY ("runId") REFERENCES public."Run"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."Trial"
    ADD CONSTRAINT "Trial_taskVersionId_fkey" FOREIGN KEY ("taskVersionId") REFERENCES public."TaskVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public."VersionDraft"
    ADD CONSTRAINT "VersionDraft_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."Account"(id);

ALTER TABLE ONLY public."VersionDraft"
    ADD CONSTRAINT "VersionDraft_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public."Project"(id);

-- Numbers 1 through 30 belong to the built-in calibration examples.
ALTER SEQUENCE public."AddedReply_number_seq" RESTART WITH 31;

-- Platform defaults from docs/prd/settings.md, before any administrator edits.
INSERT INTO public."ExperimentLimitsVersion"
  ("number", "minutesPerTrial", "tokensPerTrial", "concurrentTrials", "processors", "memoryGb", "diskGb", "addresses")
  VALUES (1, 30, 500000, 8, 4, 8, 20, '{}');

COMMIT;
