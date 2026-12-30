import { createHash } from 'node:crypto';
import { Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import {
  parseRunFiguresResult,
  type RunFiguresRequest,
  type RunFiguresResult,
  type RunMeasures,
} from '@goblet/contracts';
import { compareConfigs } from '../configs/config-difference.js';
import { endedStates } from '../experiments/comparison-request.js';
import { describeVersion, withSaver } from '../models/versions.js';
import { PlatformFault, postInternal } from '../orchestrator/internal-call.js';
import { readContent } from '../tasks/versions.js';
import { configChanges } from '../trail/differences.js';
import type { Db } from '../trail/sources.js';
import type { CheckReply } from './check-reply.js';
import { readRuns, type RecordedRun, type RecordedRuns } from './read-runs.js';
import type { Filters, Pair } from './runs.schema.js';
import { isScored, shareTasks } from './shared-tasks.js';
import { runUsage, usagePerTrial } from './trace-cost.js';
import { taskSets } from './versions.js';

type RunHistory = Awaited<ReturnType<typeof listRuns>>;
export type RunRow = RunHistory['runs'][number];

/** Working out the figures of a run with many trials takes longer than other calls. */
const FIGURES_LIMIT_MS = 5 * 60_000;
const logger = new Logger('RunFigures');

/**
 * The answers of the grading service, the last one used at the end. The same request always has the
 * same answer, and it holds every result, so a diagnosis or another official score version makes
 * another request. Pages that ask at the same time wait for one answer.
 */
const answers = new Map<string, Promise<RunFiguresResult>>();
const MOST_ANSWERS = 500;

function figuresOf(url: string, request: RunFiguresRequest): Promise<RunFiguresResult> {
  const key = createHash('sha256').update(JSON.stringify(request)).digest('base64');
  const answer = answers.get(key) ?? workOutFigures(url, request);
  answers.delete(key);
  answers.set(key, answer);
  answer.catch(() => answers.delete(key));
  for (const oldest of answers.keys()) {
    if (answers.size <= MOST_ANSWERS) break;
    answers.delete(oldest);
  }
  return answer;
}

/** The figures of one run. An outage of the grading service is not an error of the request. */
async function workOutFigures(url: string, request: RunFiguresRequest): Promise<RunFiguresResult> {
  try {
    const address = new URL('/run-figures', url).href;
    const answer = await postInternal('The grading service', address, request, FIGURES_LIMIT_MS);
    if (answer.ok) return parseRunFiguresResult(await answer.json());
    throw new PlatformFault(
      `The grading service refused a call, with status ${String(answer.status)}.`,
    );
  } catch (error) {
    if (!(error instanceof PlatformFault)) throw error;
    logger.warn(error.message);
    throw new ServiceUnavailableException('Run figures are unavailable.');
  }
}

function figure(f?: RunMeasures['pass_rate'] | RunMeasures['figures']['cost_per_trial_usd']) {
  return f?.state === 'known' ? { value: f.value, interval: f.interval } : null;
}
function measures(m?: RunMeasures) {
  return {
    passRate: figure(m?.pass_rate),
    costPerTrial: figure(m?.figures.cost_per_trial_usd),
    medianTime: figure(m?.figures.median_duration_ms),
    tokensPerTrial: figure(m?.figures.tokens_per_trial),
  };
}

export async function listRuns(
  db: Db,
  url: string,
  checks: CheckReply,
  projectId: string,
  q: Filters,
  ids?: string[],
  /** Without the figures of each task and the usage beside the figures, which take longest. */
  totalsOnly = false,
) {
  const recorded = await readRuns(db, projectId, q, ids);
  // Only the overview partitions its task intersection. An explicit pair always
  // uses the same questions on both sides, even across experiments.
  const byExperiment = q.scope === 'experiment' && !ids;
  const { sharedTasks, leftOutTasks } = await shareTasks(recorded, checks, q, byExperiment);
  const sets = await taskSets(
    db,
    projectId,
    recorded.runs.flatMap(({ plan }) => plan.taskSetVersionId ?? []),
  );
  // A run gets figures only once its experiment has ended.
  const ended = recorded.runs.filter((one) => one.ended && !totalsOnly);
  const usage = await runUsage(
    db,
    ended.map(({ run }) => run.id),
  );
  const runs = [];
  for (const one of recorded.runs) {
    const taskIds = sharedTasks
      .filter((t) => !byExperiment || t.experimentId === one.run.experimentId)
      .map((t) => t.taskId);
    runs.push({
      ...describeRun(one),
      ...(await runFigures(url, recorded, one, taskIds, usage, q, totalsOnly)),
      taskSet: sets.get(one.plan.taskSetVersionId ?? '') ?? null,
    });
  }
  return { runs, sharedTasks, leftOutTasks };
}

/** What is recorded of a run, whichever tasks it shares with others. */
function describeRun({
  run,
  plan,
  role,
  configVersion,
  score,
  number,
  tasks,
  outcome,
  revised,
}: RecordedRun) {
  const { experiment } = run;
  return {
    id: run.id,
    number: run.number,
    configPlace: 1 + plan.compared.findIndex((c) => c.configVersionId === run.configVersionId),
    configVersion,
    experiment: { id: experiment.id, name: experiment.name },
    role,
    state: experiment.state,
    endedAt: experiment.runEvents[0]?.at.toISOString() ?? null,
    verdict:
      experiment.state === 'cancelled' ? ('no_verdict' as const) : (outcome?.verdict ?? null),
    totalTrials: run.trials.length,
    scoreVersion: number,
    revised: revised ?? null,
    recorded: outcome ?? null,
    taskSetVersionId: plan.taskSetVersionId,
    modelEntryVersionId: run.trials[0]?.modelEntryVersionId ?? null,
    ...(score?.oracle && { oracle: true }),
    judge: score?.judgeModelEntryId
      ? {
          scoreVersionId: score.id,
          modelEntryId: score.judgeModelEntryId,
          realModel: score.realModel,
        }
      : null,
    taskVersions: [...tasks.values()].map((v) => ({
      taskId: v.taskId,
      versionId: v.id,
      number: v.number,
      name: v.task.name,
      main: plan.tasks.some((t) => t.taskVersionId === v.id && t.main),
    })),
  };
}

/** The figures of a run over the tasks that it shares, in all and for each task. */
async function runFigures(
  url: string,
  { trials, gradedFirstTry }: RecordedRuns,
  { run, plan, ended, tasks }: RecordedRun,
  taskIds: string[],
  usage: Awaited<ReturnType<typeof runUsage>>,
  q: Filters,
  totalsOnly: boolean,
) {
  const included = taskIds.map((taskId) => ({
    taskId,
    trials: run.trials.filter((t) => t.taskVersionId === tasks.get(taskId)?.id),
  }));
  // Reliability includes tasks lost to a fault on either side of the comparison.
  const clean = new Map<string, boolean>();
  if (run.experiment.state === 'completed') {
    for (const { id, taskVersionId } of run.trials)
      clean.set(taskVersionId, (clean.get(taskVersionId) ?? true) && gradedFirstTry.has(id));
  }
  const result =
    ended && (included.length || clean.size)
      ? await figuresOf(url, {
          by_task: !totalsOnly,
          clean_tasks: [...clean.values()],
          level: plan.analysis.confidenceLevel / 100,
          seed: run.experiment.seed ?? 0,
          awaiting_diagnosis:
            q['awaiting-diagnosis'] === 'left-out' ? 'leave_out' : 'count_as_failures',
          tasks: included.map((t) => ({
            task: t.taskId,
            trials: t.trials.flatMap(({ id }) => trials.get(id) ?? []),
          })),
        })
      : null;
  // A trace covers the same scored trials as the figures beside it, or it is left out.
  const withTrace = (m: RunMeasures | undefined, of: typeof included) => {
    const scored = of.flatMap((t) => t.trials).filter(({ id }) => isScored(trials.get(id), q));
    const trace =
      m && scored.length === m.figures.trials
        ? usagePerTrial(scored.map(({ id }) => usage.get(id)))
        : undefined;
    return { ...measures(m), ...(trace && { trace }) };
  };
  return {
    ...withTrace(result?.overall, included),
    reliability: result?.reliability ?? null,
    scoredTrials: result?.overall.figures.trials ?? 0,
    byTask:
      result?.by_task.map((m) => ({
        taskId: m.id,
        ...withTrace(
          m,
          included.filter((t) => t.taskId === m.id),
        ),
      })) ?? [],
  };
}

export async function runDetail(db: Db, history: RunHistory) {
  const row = history.runs[0];
  if (!row) throw new NotFoundException();
  const model = row.modelEntryVersionId
    ? await db.modelEntryVersion.findUnique({
        where: { id: row.modelEntryVersionId },
        include: withSaver,
      })
    : null;
  const versions = await db.taskVersion.findMany({
    where: { id: { in: row.taskVersions.map((t) => t.versionId) } },
  });
  return {
    ...row,
    modelEntry: model ? describeVersion(model) : null,
    harnessBuild: { id: row.configVersion.harnessBuildId, ...row.configVersion.harness },
    taskVersions: row.taskVersions.map((t) => {
      const v = versions.find((v) => v.id === t.versionId);
      if (!v) throw new NotFoundException();
      const { checks, criteria, scoring, passMark } = readContent(v);
      return {
        ...t,
        checks: checks.map((c) => (c.type === 'unit_tests' ? { name: c.name, type: c.type } : c)),
        rubric: {
          criteria: criteria.map(({ id, text, weight, required }) => ({
            id,
            text,
            weight,
            required,
          })),
          passMark,
          scoring,
        },
      };
    }),
    leftOutTasks: history.leftOutTasks,
  };
}

export function compareRuns({ runs, leftOutTasks, sharedTasks }: RunHistory, q: Pair) {
  const first = runs.find((r) => r.id === q.a),
    second = runs.find((r) => r.id === q.b);
  if (!first || !second) throw new NotFoundException();
  const planned = first.experiment.id === second.experiment.id && first.role !== second.role;
  // The recorded direction also determines which settings, task rates and verdict are shown first.
  const [a, b] = planned && first.role === 'compared' ? [second, first] : [first, second];
  const compared = compareConfigs(a.configVersion, b.configVersion);
  const changes = configChanges(compared.differences);
  if (a.taskSetVersionId !== b.taskSetVersionId)
    changes.push({
      part: 'question',
      name: 'Task set',
      before: a.taskSetVersionId,
      after: b.taskSetVersionId,
    });
  if (a.judge?.modelEntryId !== b.judge?.modelEntryId || a.judge?.realModel !== b.judge?.realModel)
    changes.push({
      part: 'judge',
      name: 'Judge',
      before: a.judge?.realModel ?? null,
      after: b.judge?.realModel ?? null,
    });
  const taskChanges = sharedTasks
    .flatMap((t) => {
      const before = a.byTask.find((m) => m.taskId === t.taskId)?.passRate?.value,
        after = b.byTask.find((m) => m.taskId === t.taskId)?.passRate?.value;
      return before === undefined || after === undefined
        ? []
        : [{ ...t, before, after, change: after - before }];
    })
    .sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
  return {
    a,
    b,
    differences: changes,
    oneThingChanged: changes.length === 1,
    planned,
    ...(planned && {
      referenceId: a.configVersion.versionId,
      configVersionId: b.configVersion.versionId,
    }),
    verdict:
      !endedStates.includes(a.state) || !endedStates.includes(b.state)
        ? null
        : planned
          ? b.verdict
          : ('no_verdict' as const),
    taskChanges,
    leftOutTasks,
  };
}
