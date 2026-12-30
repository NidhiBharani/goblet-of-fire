import { runUsage, usagePerTrial } from './trace-cost.js';
import { rubrics } from '../judge/assessments.js';
import { inUseStates } from '../reviews/labels.js';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import {
  parseComparisonResult,
  parseRunFiguresResult,
  type ComparedTrial,
  type RunFiguresRequest,
  type RunMeasures,
  type ComparisonOutcome,
} from '@goblet/contracts';
import { readConfigVersions } from '../configs/config-versions.js';
import { countsAs, endedStates, readTrials } from '../experiments/comparison-request.js';
import { planSchema } from '../experiments/plan.js';
import { isId } from '../is-id.js';
import { officialFigures } from '../judge/score-versions.js';
import { judgeChoice } from '../judge/judge-choice.js';
import { sameRealModel, describeVersion, withSaver } from '../models/versions.js';
import { callInternal } from '../orchestrator/internal-call.js';
import { readContent, snapshot } from '../tasks/versions.js';
import { configChanges } from '../trail/differences.js';
import { compareConfigs } from '../configs/config-difference.js';
import type { Db } from '../trail/sources.js';
import { profileSelection, recordedProfile } from '../profiles/versions.js';
import { taskSets } from './versions.js';
import type { CheckReply } from './check-reply.js';
import type { Filters, Pair, RunHistory } from './runs.schema.js';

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
export async function figures(url: string, request: RunFiguresRequest) {
  const response = await callInternal('Grading', new URL('/run-figures', url).href, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(300000),
  });
  if (!response.ok) throw new ServiceUnavailableException('Run figures are unavailable.');
  return parseRunFiguresResult(await response.json());
}

export async function listRuns(
  db: Db,
  url: string,
  checks: CheckReply,
  projectId: string,
  q: Filters,
  ids?: string[],
) {
  const selectedRuns = {
    ...(ids ? { id: { in: ids } } : {}),
    ...(q.experiment ? { experimentId: q.experiment } : {}),
  };
  const configs = await readConfigVersions(db, {
    config: { projectId, ...(q.config ? { id: q.config } : {}) },
    ...(q['config-version'] ? { id: q['config-version'] } : {}),
    ...(q.model
      ? isId(q.model)
        ? { modelEntryId: q.model }
        : { modelEntry: { name: q.model } }
      : {}),
    ...(q.harness
      ? isId(q.harness)
        ? { harnessBuildId: q.harness }
        : { harnessBuild: { name: q.harness } }
      : {}),
    runs: { some: selectedRuns },
  });
  const rows = await db.run.findMany({
    where: {
      projectId,
      ...(!ids ? { experiment: { archivedAt: null } } : {}),
      configVersionId: { in: configs.map((c) => c.versionId) },
      ...selectedRuns,
      ...(q.agent ? { trials: { some: { taskVersion: { task: { agentId: q.agent } } } } } : {}),
    },
    include: {
      experiment: {
        include: {
          results: true,
          runEvents: {
            where: { type: { in: ['completed', 'cancelled'] } },
            take: 1,
            select: { at: true },
          },
        },
      },
      trials: {
        select: {
          id: true,
          taskVersionId: true,
          profileVersion: profileSelection,
          modelEntryVersionId: true,
          state: true,
          scores: {
            select: {
              number: true,
              taskVersionId: true,
              judgeModelEntryId: true,
              realModel: true,
              ending: true,
            },
          },
        },
        orderBy: { place: 'asc' },
      },
    },
    orderBy: { number: 'desc' },
  });
  if (ids && rows.length !== ids.length) throw new NotFoundException();
  // Run lists always report the overall baseline. A two-run comparison can have its own reference.
  const comparedIds =
    ids?.length === 2 && rows[0]?.experimentId === rows[1]?.experimentId
      ? new Set(rows.map((r) => r.configVersionId))
      : undefined;
  const scores = await db.scoreVersion.findMany({
    where: {
      experimentId: { in: rows.map((r) => r.experimentId) },
      OR: [{ number: 1 }, { official: true }],
    },
    select: {
      id: true,
      experimentId: true,
      number: true,
      oracle: true,
      judgeModelEntryId: true,
      realModel: true,
    },
  });
  const current = q.scoring === 'current';
  const official = current
    ? await officialFigures(
        db,
        rows.map((r) => r.experimentId),
      )
    : null;
  const judge = current ? await judgeChoice(db) : null;
  // Repeated trials need the same versions. Never fetch the entire edit history
  // (including private grading material) to compare runs.
  const originalIds = new Set<string>();
  const markedIds = new Set<string>();
  for (const run of rows) {
    const number = official?.get(run.experimentId)?.number ?? 1;
    for (const trial of run.trials) {
      originalIds.add(trial.taskVersionId);
      const score = trial.scores.find((s) => s.number === number);
      if (score) markedIds.add(score.taskVersionId);
    }
  }
  const versions = await db.taskVersion.findMany({
    where: {
      task: { projectId, ...(q.agent ? { agentId: q.agent } : {}) },
      OR: [
        { id: { in: [...originalIds, ...markedIds] } },
        ...(current
          ? [
              {
                state: { state: { in: inUseStates } },
                task: { versions: { some: { id: { in: [...originalIds] } } } },
              },
            ]
          : []),
      ],
    },
    include: { state: true, task: { include: { agent: { select: { id: true, name: true } } } } },
    orderBy: { number: 'desc' },
  });
  const byId = new Map(
    versions.map((v) => [v.id, { ...v, hash: snapshot(readContent(v)).partHashes }]),
  );
  // A draft, a return or an open review leaves the accepted version in use.
  const inUse = new Map(
    [...byId.values()]
      .reverse()
      .filter((v) => inUseStates.includes(v.state?.state ?? ''))
      .map((v) => [v.taskId, v]),
  );
  const tasksById = new Map(versions.map((v) => [v.taskId, v.task]));
  const trials = new Map<string, ComparedTrial>();
  const gradedFirstTry = new Set<string>();
  const candidates = [];
  const loaded = new Set<string>();
  for (const r of rows) {
    const { experiment: e } = r;
    const configVersion = configs.find((c) => c.versionId === r.configVersionId);
    if (!configVersion) throw new NotFoundException();
    const plan = planSchema.parse(e.plan);

    const scoring = official?.get(e.id);
    const number = scoring?.number ?? 1;
    const selected = scores.find((s) => s.experimentId === e.id && s.number === number);
    const results = scoring?.recorded ?? e.results;
    const ended = endedStates.includes(e.state);
    if (ended && !loaded.has(e.id)) {
      await readTrials(db, e.id, number, scoring?.cutoff ?? true, undefined, {
        byId: trials,
        gradedFirstTry,
      });
      loaded.add(e.id);
    }
    const pair =
      comparedIds &&
      plan.comparisons?.find(
        (p) => comparedIds.has(p.referenceId) && comparedIds.has(p.configVersionId),
      );
    const reference = pair?.referenceId ?? plan.baselineId;
    const role =
      r.configVersionId !== reference
        ? ('compared' as const)
        : pair
          ? ('reference' as const)
          : ('baseline' as const);
    const form =
      ended && results
        ? parseComparisonResult(
            q['awaiting-diagnosis'] === 'left-out' ? results.leftOut : results.countedAsFailures,
          )
        : null;
    const revised =
      ended && scoring?.revised
        ? parseComparisonResult(
            q['awaiting-diagnosis'] === 'left-out'
              ? scoring.results.leftOut
              : scoring.results.countedAsFailures,
          ).comparisons.find((c) => c.reference === reference && c.config === r.configVersionId)
        : null;
    const outcome = form?.comparisons.find(
      (c) => c.reference === reference && c.config === r.configVersionId,
    );
    const verdict: ComparisonOutcome['verdict'] | null =
      e.state === 'cancelled' ? 'no_verdict' : (outcome?.verdict ?? null);
    const tasks = new Map(
      r.trials.flatMap((t) => {
        const v = byId.get(t.taskVersionId);
        return v ? [[v.taskId, v] as const] : [];
      }),
    );
    candidates.push({
      r,
      e,
      plan,
      role,
      ended,
      configVersion,
      selected,
      number,
      tasks,
      verdict,
      revised,
      outcome,
    });
  }
  // Only the overview partitions its task intersection. An explicit pair always
  // uses the same questions on both sides, even across experiments.
  const grouped = q.scope === 'experiment' && !ids;
  const scopes = Map.groupBy(candidates, ({ e }) => (grouped ? e.id : undefined));
  const leftOutTasks: {
    experimentId?: string;
    taskId: string;
    name: string;
    why: string;
    rescore: boolean;
  }[] = [];
  const sharedTasks = [];
  for (const [experimentId, prepared] of scopes) {
    const scope = experimentId ? { experimentId } : {};
    const members = new Set(prepared.flatMap(({ tasks }) => [...tasks.keys()]));
    for (const [taskId, { name, agent }] of tasksById) {
      if (!members.has(taskId)) continue;
      const newest = inUse.get(taskId);
      const first = prepared[0]?.tasks.get(taskId);
      let why = '',
        rescore = false;
      const pending = [];
      for (const { r, ended, number, tasks, plan, selected } of prepared) {
        const used = tasks.get(taskId);
        if (!used || !first) {
          why = 'Not in every run.';
          break;
        }
        if (official?.get(r.experimentId)?.excluded.has(used.id)) {
          why = 'Excluded from the official score version.';
          break;
        }
        const target = current ? newest : used;
        if (!target) {
          why = 'No ready version is in use.';
          break;
        }
        if (
          used.hash.question !== first.hash.question ||
          used.hash.question !== target.hash.question
        ) {
          why = 'The question changed. Rerun this task.';
          break;
        }
        if (!current || !ended) continue;
        const judged = rubrics(readContent(target));
        const rubric = judged.length > 0;
        for (const t of r.trials) {
          if (t.taskVersionId !== used.id) continue;
          const trial = trials.get(t.id);
          if (!trial) continue;
          const score = t.scores.find((s) => s.number === number);
          if (
            !score ||
            trial.result !== countsAs(score.ending) ||
            ![
              'passed',
              'failed_wrong_result',
              'failed_awaiting_diagnosis',
              'not_scored_judge_fault',
            ].includes(score.ending)
          )
            continue;
          const marked = byId.get(score.taskVersionId);
          const changed =
            marked?.hash.criteria !== target.hash.criteria ||
            marked?.hash.reasoning !== target.hash.reasoning ||
            marked?.hash.answer !== target.hash.answer;
          const choice = judge ?? selected;
          const model = choice?.realModel;
          const differentJudge =
            !selected?.oracle &&
            (score.judgeModelEntryId !== (judge?.modelEntryId ?? selected?.judgeModelEntryId) ||
              !model ||
              !sameRealModel(score.realModel, model));
          if (
            rubric &&
            (changed ||
              differentJudge ||
              score.ending === 'not_scored_judge_fault' ||
              judged.some((r) => (plan.analysis.rubricPassMark ?? r.passMark) !== r.passMark))
          ) {
            why = 'The current judge has not marked every reply with this rubric.';
            rescore = true;
            break;
          }
          if (marked?.hash.checks !== target.hash.checks || (changed && !rubric))
            pending.push({ trial, id: t.id, score: score.number });
        }
        if (why) break;
      }
      if (why) {
        leftOutTasks.push({ ...scope, taskId, name, why, rescore });
        continue;
      }
      if (newest) {
        for (const p of pending) {
          const result = await checks.grade(p.id, newest.id, p.score);
          if (result === 'rerun') {
            why = 'A required step or its evidence is missing. Rerun this task.';
            break;
          }
          if (result === 'rescore') {
            why = 'The current judge has not marked the revised sequence of steps.';
            rescore = true;
            break;
          }
          p.trial.result = countsAs(result);
        }
        if (why) {
          leftOutTasks.push({ ...scope, taskId, name, why, rescore });
          continue;
        }
      }
      // A task with no score on one side cannot contribute to either total.
      if (
        prepared.length > 1 &&
        prepared.some(
          ({ r, ended, tasks }) =>
            ended &&
            !r.trials.some((t) => {
              if (t.taskVersionId !== tasks.get(taskId)?.id) return false;
              const result = trials.get(t.id)?.result;
              return (
                result === 'passed' ||
                result === 'failed' ||
                (result === 'awaiting_diagnosis' && q['awaiting-diagnosis'] !== 'left-out')
              );
            }),
        )
      ) {
        leftOutTasks.push({
          ...scope,
          taskId,
          name,
          why: 'No scored trial in one or more runs.',
          rescore: false,
        });
        continue;
      }
      sharedTasks.push({ ...scope, taskId, name, agent, rescored: pending.length > 0 });
    }
  }
  const sets = await taskSets(
    db,
    projectId,
    candidates.flatMap(({ plan }) => plan.taskSetVersionId ?? []),
  );
  const usage = await runUsage(
    db,
    rows.map((r) => r.id),
  );
  const runs = [];
  for (const {
    r,
    e,
    plan,
    role,
    ended,
    configVersion,
    number,
    selected,
    tasks,
    verdict,
    revised,
    outcome,
  } of candidates) {
    const included = sharedTasks.filter((t) => !grouped || t.experimentId === e.id);
    const scored = included.flatMap(({ taskId, agent }) =>
      r.trials.flatMap((t) => {
        if (t.taskVersionId !== tasks.get(taskId)?.id) return [];
        const result = trials.get(t.id)?.result;
        if (
          !result ||
          result === 'not_scored' ||
          (result === 'awaiting_diagnosis' && q['awaiting-diagnosis'] === 'left-out')
        )
          return [];
        return [{ taskId, agentId: agent?.id, usage: usage.get(t.id) }];
      }),
    );
    const metrics = (m: RunMeasures | undefined, subset: typeof scored) => {
      const trace =
        m && subset.length === m.figures.trials
          ? usagePerTrial(subset.map((t) => t.usage))
          : undefined;
      return { ...measures(m), ...(trace && { trace }) };
    };
    // Reliability includes tasks lost to a fault on either side of the comparison.
    const clean = new Map<string, boolean>();
    if (e.state === 'completed') {
      for (const trial of r.trials) {
        const key = trial.taskVersionId;
        clean.set(key, (clean.get(key) ?? true) && gradedFirstTry.has(trial.id));
      }
    }
    const result =
      ended && (included.length || clean.size)
        ? await figures(url, {
            clean_tasks: [...clean.values()],
            level: plan.analysis.confidenceLevel / 100,
            seed: e.seed ?? 0,
            awaiting_diagnosis:
              q['awaiting-diagnosis'] === 'left-out' ? 'leave_out' : 'count_as_failures',
            tasks: included.map(({ taskId, agent }) => ({
              task: taskId,
              // Older grading servers still require a group on every row.
              agent: agent?.id ?? 'unknown',
              trials: r.trials.flatMap((t) =>
                t.taskVersionId === tasks.get(taskId)?.id ? (trials.get(t.id) ?? []) : [],
              ),
            })),
          })
        : null;
    const profiles = new Map(
      r.trials.map((t) => [t.taskVersionId, recordedProfile(t.profileVersion)]),
    );
    runs.push({
      id: r.id,
      number: r.number,
      configPlace: 1 + plan.compared.findIndex((c) => c.configVersionId === r.configVersionId),
      configVersion,
      experiment: { id: e.id, name: e.name },
      role,
      state: e.state,
      endedAt: e.runEvents[0]?.at.toISOString() ?? null,
      verdict,
      ...metrics(result?.overall, scored),
      reliability: result?.reliability ?? null,
      totalTrials: r.trials.length,
      scoredTrials: result?.overall.figures.trials ?? 0,
      byAgent: !plan.agentIds
        ? []
        : (result?.by_agent
            .filter((m) => m.id !== 'unknown')
            .map((m) => ({
              agentId: m.id,
              ...metrics(
                m,
                scored.filter((t) => t.agentId === m.id),
              ),
            })) ?? []),
      byTask:
        result?.by_task.map((m) => ({
          taskId: m.id,
          ...metrics(
            m,
            scored.filter((t) => t.taskId === m.id),
          ),
        })) ?? [],
      scoreVersion: number,
      revised: revised ?? null,
      recorded: outcome ?? null,
      taskSetVersionId: plan.taskSetVersionId,
      taskSet: sets.get(plan.taskSetVersionId ?? '') ?? null,
      modelEntryVersionId: r.trials[0]?.modelEntryVersionId ?? null,
      ...(selected?.oracle && { oracle: true }),
      judge: selected?.judgeModelEntryId
        ? {
            scoreVersionId: selected.id,
            modelEntryId: selected.judgeModelEntryId,
            realModel: selected.realModel,
          }
        : null,
      taskVersions: [...tasks.values()].map((v) => ({
        taskId: v.taskId,
        versionId: v.id,
        number: v.number,
        name: v.task.name,
        agent: plan.agentIds ? v.task.agent : null,
        profile: profiles.get(v.id) ?? null,
        main: plan.tasks.some((t) => t.taskVersionId === v.id && t.main),
      })),
    });
  }
  return { runs, sharedTasks, leftOutTasks };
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
  const compared = compareConfigs(
    {
      ...a.configVersion,
      modelEntryVersionId: a.configVersion.modelEntryVersionId ?? a.modelEntryVersionId,
    },
    {
      ...b.configVersion,
      modelEntryVersionId: b.configVersion.modelEntryVersionId ?? b.modelEntryVersionId,
    },
  );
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
