import {
  parseJudgeAgreementResult,
  parseTraceEvent,
  type ModelCall,
  type TraceEvent,
} from '@goblet/contracts';
import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
import {
  harnessSettingsSchema,
  configSettingsSchema,
  type ConfigSettings,
} from '../configs/config.schema.js';
import type { Experiment, Prisma } from '../generated/prisma/client.js';
import { sameRealModel } from '../models/versions.js';
import { labels, reviewed } from '../reviews/labels.js';
import { limitsSchema } from '../tasks/task.schema.js';
import { trialTermsSchema } from '../trials/trial.schema.js';
import { endedStates } from './comparison-request.js';
import { readRunOrder } from './experiment-trials.js';
import type { Plan } from './plan.js';
import {
  checkedSettingSchema,
  type CheckedSetting,
  type MemoryFound,
  type SettingEvidence,
  type Validity,
} from './validity.schema.js';

type Db = Prisma.TransactionClient;
type Value = SettingEvidence['requested'];
type Applied = SettingEvidence['applied'][number];
type Sent = ModelCall['settings_sent'];

/** What the last attempt of a trial left as evidence of its settings. */
interface Evidence {
  /** Each different set of settings that went to the model, with the real model that answered. */
  sent: { settings: Sent; realModel: string | null }[];
  steps: number;
  /** A call was refused, over the steps or the tokens. */
  refused: boolean;
  /** Its memory events and those of its step limit, in order. */
  events: TraceEvent[];
}

/** What a trial was asked to run with. */
interface Asked {
  settings: ConfigSettings;
  model: string;
  realModel: string | null;
  seeded: boolean;
  /** The step budget of the config, or that of the task when it is lower. */
  steps: number;
}

/** What lets a person trust a locked experiment: the settings its trials really had, and its judge. */
export async function readValidity(db: Db, experiment: Experiment, plan: Plan): Promise<Validity> {
  const { id, lockedAt, state, taskReviews } = experiment;
  if (!lockedAt) throw new ConflictException('The plan is not locked, so nothing has run.');
  const taskIds = plan.tasks.map(({ taskVersionId }) => taskVersionId);
  const reviews = await labels(db, taskIds, taskReviews);
  return {
    settings: endedStates.includes(state) ? await readSettings(db, id, plan) : null,
    judge: await readJudge(db, id, plan, lockedAt),
    tasks: {
      reviewed: reviews.filter(({ review }) => reviewed(review)).length,
      total: taskIds.length,
    },
  };
}

async function readJudge(
  db: Db,
  id: string,
  plan: Plan,
  lockedAt: Date,
): Promise<Validity['judge']> {
  const { judgeModelEntryId: modelEntryId } = plan.analysis;
  if (!modelEntryId) return null;
  const tasks = await db.taskVersion.findMany({
    where: { id: { in: plan.tasks.map(({ taskVersionId }) => taskVersionId) } },
    select: { criteria: true, steps: { select: { criteria: true } } },
  });
  // A plan can name a judge that none of its tasks needs.
  if (
    !tasks.some((t) =>
      [...t.steps, t].some(({ criteria }) => Array.isArray(criteria) && criteria.length),
    )
  )
    return null;
  const { name } = await db.modelEntry.findUniqueOrThrow({ where: { id: modelEntryId } });
  const locked = await db.scoreVersion.findUnique({
    where: { experimentId_number: { experimentId: id, number: 1 } },
    select: { realModel: true },
  });
  const calibration = await db.judgeCalibration.findFirst({
    where: {
      modelEntryId,
      state: { in: ['eligible', 'ineligible'] },
      createdAt: { lte: lockedAt },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { figures: true },
  });
  const figures = calibration?.figures ? parseJudgeAgreementResult(calibration.figures) : null;
  return {
    name,
    realModel: locked?.realModel ?? null,
    agreement: figures && { percent: figures.agreement, total: figures.total },
  };
}

async function readSettings(
  db: Db,
  experimentId: string,
  plan: Plan,
): Promise<NonNullable<Validity['settings']>> {
  // One by one: this can be inside a transaction, and that has a single connection.
  const order = (await readRunOrder(db, experimentId, {}, plan)).filter(({ result }) => result);
  const asked = await readAsked(db, experimentId);
  const evidence = await readEvidence(db, experimentId);
  const checked = order.flatMap((trial) => {
    const wanted = asked.get(trial.id);
    if (!wanted) return [];
    const found = evidence.get(trial.id);
    const values = compare(wanted, found);
    return [
      {
        trial,
        wanted,
        steps: found?.steps ?? 0,
        values,
        scored: trial.countsAs !== 'not-scored',
        differs: checkedSettingSchema.options.filter((setting) =>
          values[setting].some(({ matches }) => matches === false),
        ),
      },
    ];
  });
  const scored = checked.filter((one) => one.scored);
  const configIds = [plan.baselineId, ...plan.compared.map((one) => one.configVersionId)];
  return {
    scored: scored.length,
    matching: scored.filter(({ steps, differs }) => steps && !differs.length).length,
    modelUnchecked: scored.filter(
      ({ differs, values }) =>
        !differs.length && values.model.some(({ matches }) => matches === null),
    ).length,
    withoutEvidence: scored.filter(({ steps }) => !steps).length,
    configs: configIds.flatMap((configVersionId) => {
      const trials = checked.filter(({ trial }) => trial.configVersionId === configVersionId);
      const [first] = trials;
      if (!configVersionId || !first) return [];
      const requested = requestOf(first.wanted);
      return [
        {
          configVersionId,
          settings: checkedSettingSchema.options.map((setting) => ({
            setting,
            requested: requested[setting],
            applied: tally(trials.map(({ values }) => values[setting])),
          })),
          mostSteps: Math.max(...trials.map(({ steps }) => steps)) || null,
          fewerStepsInTasks: trials.some(({ wanted }) => wanted.steps < wanted.settings.stepBudget),
          differing: trials
            .filter(({ differs }) => differs.length)
            .map(({ trial, scored, differs }) => ({
              trialId: trial.id,
              taskName: trial.taskName ?? '',
              index: trial.index,
              scored,
              settings: differs,
            })),
        },
      ];
    }),
  };
}

function requestOf({ settings, model, realModel }: Asked): Record<CheckedSetting, Value> {
  return {
    memory: settings.memoryMode,
    thinking_effort: settings.thinkingEffort,
    temperature: settings.temperature,
    max_output_tokens: settings.maxOutputTokens,
    step_budget: settings.stepBudget,
    model: realModel ?? model,
  };
}

/** The values found in one trial. None for a setting that nothing in it shows. */
function compare(
  asked: Asked,
  found: Evidence | undefined,
): Record<CheckedSetting, Omit<Applied, 'trials'>[]> {
  const { settings, model, realModel } = asked;
  const sent = found?.sent ?? [];
  const values = (key: 'temperature' | 'thinking_effort' | 'max_output_tokens', requested: Value) =>
    [...new Set(sent.map((call) => call.settings[key]))].map((value) => ({
      value,
      matches: value === requested,
    }));
  // Without a call the harness never got to load its memory.
  const memory = found && sent.length ? memoryIn(found.events) : null;
  return {
    memory: memory ? [{ value: memory, matches: memoryMatches(asked, memory) }] : [],
    thinking_effort: values('thinking_effort', settings.thinkingEffort),
    temperature: values('temperature', settings.temperature),
    max_output_tokens: values('max_output_tokens', settings.maxOutputTokens),
    step_budget: found ? stopsIn(found, asked.steps) : [],
    model: [
      ...new Map(
        sent.flatMap((call) => {
          // A name that is not the config's went to another model, whatever that answered.
          if (call.settings.model !== model)
            return [[call.settings.model, { value: call.settings.model, matches: false }]];
          if (call.realModel === null) return [];
          // An entry whose real model was not known at the lock can only be compared by its name.
          const same = sameRealModel(realModel ?? model, call.realModel);
          const matches = same || realModel !== null ? same : null;
          return [[call.realModel, { value: call.realModel, matches }]] as const;
        }),
      ).values(),
    ],
  };
}

/** An adapter reports the memory it loads before the first call, and nothing when memory is off. */
function memoryIn(events: TraceEvent[]): MemoryFound {
  const memory = events.filter(({ type }) => type.startsWith('memory_'));
  if (!memory.length) return 'none';
  const written = memory.findIndex(({ type }) => type === 'memory_written');
  const atStart = written < 0 ? memory : memory.slice(0, written);
  return atStart.some(
    (event) => event.type === 'memory_loaded' && (event.session ?? 1) === 1 && event.text.trim(),
  )
    ? 'text'
    : 'empty';
}

function memoryMatches({ settings, seeded }: Asked, found: MemoryFound): boolean {
  switch (settings.memoryMode) {
    case 'off':
      return found === 'none';
    case 'on':
      return found === 'empty';
    case 'on_from_seed':
      return found === (seeded ? 'text' : 'empty');
    case 'shared':
      // What earlier trials left, which can be nothing.
      return found !== 'none';
  }
}

/** Where the trial was stopped, by the harness or by the gateway, or that it went past its budget. */
function stopsIn({ events, steps, refused }: Evidence, budget: number) {
  if (steps > budget) return [{ value: steps, matches: false }];
  const limit = events.find((event) => event.type === 'limit_reached' && event.limit === 'steps');
  const at = limit?.type === 'limit_reached' ? limit.value : refused && steps === budget && steps;
  return at ? [{ value: at, matches: at === budget }] : [];
}

function tally(trials: Omit<Applied, 'trials'>[][]): Applied[] {
  const counts = new Map<string, Applied>();
  for (const { value, matches } of trials.flat()) {
    const key = JSON.stringify([value, matches]);
    const seen = counts.get(key);
    if (seen) seen.trials += 1;
    else counts.set(key, { value, matches, trials: 1 });
  }
  return [...counts.values()].sort((a, b) => b.trials - a.trials);
}

async function readAsked(db: Db, experimentId: string): Promise<Map<string, Asked>> {
  const trials = await db.trial.findMany({
    where: { run: { experimentId } },
    select: {
      id: true,
      terms: true,
      configVersionId: true,
      taskVersionId: true,
      profileVersionId: true,
      modelEntryVersion: { select: { realModel: true } },
    },
  });
  const configs = await db.configVersion.findMany({
    where: { runs: { some: { experimentId } } },
    select: {
      id: true,
      settings: true,
      harnessSettings: true,
      modelEntry: { select: { name: true } },
    },
  });
  const tasks = await db.taskVersion.findMany({
    where: { trials: { some: { run: { experimentId } } } },
    select: { id: true, limits: true },
  });
  const profiles = await db.behaviourProfileVersion.findMany({
    where: { trials: { some: { run: { experimentId } } } },
    select: { id: true, seedMemoryVersion: { select: { text: true } } },
  });
  const configOf = new Map(
    configs.map(({ id, settings, harnessSettings, modelEntry }) => [
      id,
      {
        settings: configSettingsSchema.parse(settings),
        model: modelEntry.name,
        inlineSeed: !!harnessSettingsSchema.nullable().parse(harnessSettings)?.seedMemoryVersionId,
      },
    ]),
  );
  const taskSteps = new Map(tasks.map((task) => [task.id, limitsSchema.parse(task.limits).steps]));
  const seeds = new Map(profiles.map((one) => [one.id, one.seedMemoryVersion?.text]));
  return new Map(
    trials.flatMap((trial) => {
      const config = configOf.get(trial.configVersionId);
      if (!config) return [];
      const terms = trialTermsSchema.nullable().parse(trial.terms);
      return [
        [
          trial.id,
          {
            ...config,
            realModel: trial.modelEntryVersion?.realModel ?? null,
            seeded: config.inlineSeed || !!seeds.get(trial.profileVersionId ?? '')?.trim(),
            steps: Math.min(
              terms?.stepBudget ?? config.settings.stepBudget,
              taskSteps.get(trial.taskVersionId) ?? Infinity,
            ),
          },
        ],
      ];
    }),
  );
}

const callRows = z.array(
  z.object({
    trialId: z.string(),
    /** A whole model call, one of those with the same settings and real model. */
    event: z.unknown().transform(parseTraceEvent),
    realModel: z.string().nullable(),
    refused: z.boolean(),
    calls: z.number(),
  }),
);
const eventRows = z.array(
  z.object({ trialId: z.string(), event: z.unknown().transform(parseTraceEvent) }),
);

/** Read from the calls and the traces of the attempts that decided the trials. */
async function readEvidence(db: Db, experimentId: string): Promise<Map<string, Evidence>> {
  const evidence = new Map<string, Evidence>();
  const of = (trialId: string) => {
    const found = evidence.get(trialId) ?? { sent: [], steps: 0, refused: false, events: [] };
    evidence.set(trialId, found);
    return found;
  };
  const calls = await db.$queryRaw`
    WITH last AS (
      SELECT DISTINCT ON (a."trialId") a.id, a."trialId"
      FROM "Attempt" a JOIN "Trial" t ON t.id = a."trialId" JOIN "Run" r ON r.id = t."runId"
      WHERE r."experimentId" = ${experimentId}::uuid
      ORDER BY a."trialId", a.number DESC
    )
    SELECT last."trialId", (ARRAY_AGG(e.event))[1] AS event, c."realModel",
           c.ending = 'refused_over_budget' AS refused, COUNT(*)::int AS calls
    FROM last JOIN "ModelCall" c ON c."attemptId" = last.id
    JOIN "TraceEvent" e ON e."attemptId" = c."attemptId" AND e.position = c.position
    GROUP BY last."trialId", (e.event->'settings_sent')::text, c."realModel", refused`;
  for (const { trialId, event, realModel, refused, calls: count } of callRows.parse(calls)) {
    const found = of(trialId);
    if (refused) found.refused = true;
    else if (event.type === 'model_call') {
      found.steps += count;
      found.sent.push({ settings: event.settings_sent, realModel });
    }
  }
  // Matched as text: a tool's output can hold a NUL, which PostgreSQL cannot look past in JSON.
  const events = await db.$queryRaw`
    WITH last AS (
      SELECT DISTINCT ON (a."trialId") a.id, a."trialId"
      FROM "Attempt" a JOIN "Trial" t ON t.id = a."trialId" JOIN "Run" r ON r.id = t."runId"
      WHERE r."experimentId" = ${experimentId}::uuid
      ORDER BY a."trialId", a.number DESC
    )
    SELECT last."trialId", e.event
    FROM last JOIN "TraceEvent" e ON e."attemptId" = last.id
    WHERE e.event::text ~ '"type": ?"(memory_loaded|memory_written|limit_reached)"'
    ORDER BY last."trialId", e.position`;
  for (const { trialId, event } of eventRows.parse(events)) of(trialId).events.push(event);
  return evidence;
}
