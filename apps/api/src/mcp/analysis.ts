import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { configSummarySchema } from '../configs/config.schema.js';
import { experimentTrialsSchema } from '../experiments/experiment.schema.js';
import { dashboardSchema, runEvidence } from '../reports/dashboard.schema.js';
import { filters } from '../reports/runs.schema.js';
import { filtersSchema, diagnosisSchema } from '../trials/failures.schema.js';
import { evidenceText } from '../trials/oracle-failures.js';
import { trialSchema } from '../trials/trial.schema.js';
import { tool, type Call } from './client.js';

const id = z.guid().toLowerCase();
const read = { readOnlyHint: true };
const page = {
  offset: z.int().nonnegative().default(0),
  limit: z.int().min(1).max(50).default(20),
};
const view = z.strictObject({
  scoring: filters.shape.scoring,
  awaitingDiagnosis: filters.shape['awaiting-diagnosis'],
});
type View = z.infer<typeof view>;
type Page = { offset: number; limit: number };

function slice<T>(all: T[], { offset, limit }: Page) {
  return {
    total: all.length,
    offset,
    limit,
    nextOffset: offset + limit < all.length ? offset + limit : null,
    items: all.slice(offset, offset + limit),
  };
}

function query({ scoring, awaitingDiagnosis }: View) {
  return new URLSearchParams({ scoring, 'awaiting-diagnosis': awaitingDiagnosis });
}

function snippet(value: string | null | undefined, limit = 240) {
  if (value == null) return null;
  const text = evidenceText(value);
  return text.length > limit ? text.slice(0, limit).toWellFormed() + '…' : text;
}

// Run history recalculates its figures on the tasks shared by the selected runs.
// Keep the service's interval and verdict. Trial counts never substitute for a task pass rate.
const dashboard = dashboardSchema.shape.runs.element.shape;
const figure = dashboard.passRate;
const verdict = dashboard.verdict.nullable();
const run = z.object({
  id,
  number: z.int(),
  state: z.string(),
  role: z.enum(['baseline', 'reference', 'compared']),
  experiment: dashboard.experiment,
  configVersion: configSummarySchema
    .omit({ configId: true, archivedAt: true, ownerId: true })
    .extend({ versionId: id }),
  scoreVersion: z.int().positive(),
  endedAt: z.string().nullable(),
  passRate: figure,
  ...runEvidence.shape,
  costPerTrial: figure,
  verdict,
  revised: z.object({ verdict }).nullish(),
});
const leftOut = z.array(
  z.object({ taskId: id, name: z.string(), why: z.string(), rescore: z.boolean() }),
);
const history = z.object({
  runs: run.array(),
  sharedTasks: z.array(z.unknown()),
  leftOutTasks: leftOut,
});
const comparison = z.object({
  a: run,
  b: run,
  planned: z.boolean(),
  verdict,
  oneThingChanged: z.boolean(),
  // A value can include system instructions, memory or a large settings object.
  differences: z.array(z.object({ part: z.string(), name: z.string() })),
  taskChanges: z.array(
    z.object({
      taskId: id,
      name: z.string(),
      before: z.number(),
      after: z.number(),
      change: z.number(),
      rescored: z.boolean(),
    }),
  ),
  leftOutTasks: leftOut,
});

const row = experimentTrialsSchema.element.omit({ suggestion: true }).extend({ id });
type Row = z.infer<typeof row>;
async function trials(call: Call, experimentId: string, options: View) {
  const path = '/experiments/' + experimentId + '/trials';
  const original = options.scoring === 'original';
  let rows = row.array().parse(await call('GET', path + (original ? '?scoring=recorded' : '')));
  // While an experiment is running only the unfiltered route returns progress.
  if (original && !rows.length)
    rows = row
      .array()
      .parse(await call('GET', path))
      .filter((t) => t.result === undefined);
  return rows.map((t) =>
    options.awaitingDiagnosis === 'left-out' && t.result === 'failed_awaiting_diagnosis'
      ? { ...t, countsAs: 'not-scored' as const }
      : t,
  );
}

function frequencies(values: Array<string | undefined | null>) {
  const result = new Map<string, number>();
  for (const v of values) if (v) result.set(v, (result.get(v) ?? 0) + 1);
  return Object.fromEntries(result);
}

function counts(rows: Row[]) {
  const passed = rows.filter((t) => t.countsAs === 'passed').length;
  const failed = rows.filter((t) => t.countsAs === 'failed').length;
  const notScored = rows.filter((t) => t.countsAs === 'not-scored').length;
  const cancelled = rows.filter((t) => t.state === 'cancelled').length;
  return {
    total: rows.length,
    tasks: new Set(rows.map((t) => t.taskVersionId)).size,
    passed,
    failed,
    scored: passed + failed,
    notScored,
    cancelled,
    pending: rows.length - passed - failed - notScored - cancelled,
    awaitingDiagnosis: rows.filter((t) => t.result === 'failed_awaiting_diagnosis').length,
    states: frequencies(rows.map((t) => t.state)),
    results: frequencies(rows.map((t) => t.result)),
    categories: frequencies(rows.map((t) => t.category)),
  };
}

// Select evidence explicitly, even when the caller can see the reference answer in the app.
const grading = trialSchema.shape.grading.shape;
const assessment = z.object({
  step: z.int().positive().nullable(),
  checks: grading.checks,
  criteria: grading.criteria.element.omit({ passExample: true, failExample: true }).array(),
});
const attempt = trialSchema.shape.attempts.element;
const output = attempt.shape.output.unwrap();
const trial = trialSchema
  .pick({
    id: true,
    state: true,
    result: true,
    category: true,
    totals: true,
    scoreVersion: true,
    scoredTaskVersionId: true,
    judgeCalls: true,
    judgeCostUsd: true,
    grade: true,
  })
  .extend({
    task: trialSchema.shape.task.pick({ name: true, versionId: true }),
    config: trialSchema.shape.config.pick({ name: true, versionId: true }),
    diagnoses: diagnosisSchema.pick({ cause: true, note: true, source: true }).array(),
    grading: z.object({
      score: grading.score,
      passMark: grading.passMark,
      reason: grading.reason,
      checks: assessment.shape.checks.optional(),
      criteria: assessment.shape.criteria.optional(),
      assessments: assessment.array().optional(),
    }),
    attempts: attempt
      .pick({ number: true, ending: true })
      .extend({
        output: output
          .pick({ finalAnswer: true })
          .extend({
            steps: output.shape.steps
              .unwrap()
              .element.pick({ position: true, prompt: true, finalAnswer: true, status: true })
              .array()
              .optional(),
          })
          .nullable(),
      })
      .array(),
  });

async function evidence(call: Call, trialId: string, scoring: View['scoring'], detail?: Page) {
  const path = '/trials/' + trialId + (scoring === 'original' ? '?scoring=recorded' : '');
  const t = trial.parse(await call('GET', path));
  if (t.id !== trialId) throw Error('Trial evidence does not match the requested trial.');
  const d = t.diagnoses[0],
    last = t.attempts.at(-1);
  const selected = t.grading.assessments ?? [
    { step: null, checks: t.grading.checks ?? [], criteria: t.grading.criteria ?? [] },
  ];
  const assessments = slice(selected, detail ?? { offset: 0, limit: 5 });
  return {
    trialId,
    task: t.task,
    config: t.config,
    state: t.state,
    result: t.result,
    category: t.category,
    scoreVersion: t.scoreVersion ?? 1,
    scoredTaskVersionId: t.scoredTaskVersionId ?? t.task.versionId,
    diagnosis: d ? { ...d, note: snippet(d.note) } : null,
    score: t.grading.score,
    passMark: t.grading.passMark,
    reason: snippet(t.grading.reason),
    totals: t.totals,
    judgeCalls: t.judgeCalls,
    judgeCostUsd: t.judgeCostUsd,
    attempts: t.attempts.length,
    ending: last?.ending ?? null,
    finalAnswer: snippet(last?.output?.finalAnswer, detail ? 3000 : 200),
    assessments: {
      ...assessments,
      items: assessments.items.map(({ step, checks, criteria }) => {
        const entry = t.grade?.assessments?.find((a) => a.step === step);
        const grade =
          entry?.grade ?? (!t.grade?.assessments?.length && selected.length === 1 ? t.grade : null);
        const reply = last?.output?.steps?.find((item) => item.position === step);
        return {
          step,
          status: entry?.status ?? reply?.status ?? null,
          weight: entry?.weight,
          required: entry?.required,
          stopOnFailure: entry?.stop_on_failure,
          ...(detail &&
            reply && {
              prompt: snippet(reply.prompt),
              reply: snippet(reply.finalAnswer, 500),
            }),
          score: grade?.score ?? null,
          passMark: grade?.pass_mark ?? null,
          passed: grade?.passed ?? null,
          rubricScore: grade?.rubric_result?.score ?? null,
          checks: {
            total: checks.length,
            types: frequencies(checks.map((c) => c.type)),
            ...frequencies(checks.map((c) => c.outcome)),
            ...(detail && {
              items: checks.slice(0, 5).map((c) => ({
                type: c.type,
                name: snippet(c.name),
                outcome: c.outcome,
                message: snippet(c.message),
              })),
            }),
          },
          criteria: {
            total: criteria.length,
            ...frequencies(
              criteria.map((c) => (c.met === undefined ? 'unmarked' : c.met ? 'met' : 'unmet')),
            ),
            ...(detail && {
              items: criteria.slice(0, 5).map((c) => ({
                id: snippet(c.id),
                text: snippet(c.text),
                weight: c.weight,
                required: c.required,
                met: c.met ?? null,
                reason: snippet(c.reason),
                quote: snippet(c.quote),
              })),
            }),
          },
        };
      }),
    },
  };
}

function usage(values: Array<number | null>) {
  const known = values.filter((value) => value !== null);
  const knownSubtotal = known.length ? known.reduce((a, b) => a + b, 0) : null;
  return {
    total: known.length === values.length ? knownSubtotal : null,
    knownSubtotal,
    unknownTrials: values.length - known.length,
  };
}

export function registerAnalysis(server: McpServer, call: Call) {
  server.registerTool(
    'list_runs',
    {
      annotations: read,
      description:
        'Find project runs, config and experiment IDs. Figures use tasks shared by the API selection. A null figure is unavailable. Requires experiment.view.',
      inputSchema: view.extend({
        ...page,
        experimentId: id.optional(),
        config: id.optional(),
        configVersionId: id.optional(),
        agent: id.optional(),
        model: z.string().optional(),
        harness: z.string().optional(),
      }),
    },
    (input) =>
      tool(async () => {
        const params = query(input);
        for (const key of ['config', 'model', 'harness', 'agent'] as const)
          if (input[key]) params.set(key, input[key]);
        if (input.experimentId) params.set('experiment', input.experimentId);
        if (input.configVersionId) params.set('config-version', input.configVersionId);
        const data = history.parse(await call('GET', '/runs?' + params.toString()));
        const { items, ...pagination } = slice(
          data.runs.filter((r) => !input.experimentId || r.experiment.id === input.experimentId),
          input,
        );
        return {
          ...pagination,
          runs: items,
          sharedTaskCount: data.sharedTasks.length,
          leftOutTaskCount: data.leftOutTasks.length,
        };
      }),
  );

  server.registerTool(
    'get_run',
    {
      annotations: read,
      description:
        'Inspect one run. Counts cover all listed trials. Evidence, diagnosis causes and agent usage (including retries) cover this page only. Null means unknown. Run figures use the service’s scoring scope. Requires experiment.view.',
      inputSchema: view.extend({
        runId: id,
        offset: page.offset,
        limit: z.int().min(1).max(10).default(5),
      }),
    },
    (input) =>
      tool(async () => {
        const { leftOutTasks, ...summary } = run
          .extend({ leftOutTasks: leftOut })
          .parse(await call('GET', '/runs/' + input.runId + '?' + query(input).toString()));
        if (summary.id !== input.runId) throw Error('Run does not match the requested run.');
        const rows = (await trials(call, summary.experiment.id, input)).filter(
          (t) =>
            t.runNumber === summary.number && t.configVersionId === summary.configVersion.versionId,
        );
        const { items, ...pagination } = slice(rows, input);
        const details = [];
        for (const t of items) {
          const data = await evidence(call, t.id, input.scoring);
          details.push({ ...data, countsAs: t.countsAs, index: t.index });
        }
        return {
          run: summary,
          scoring: input.scoring,
          awaitingDiagnosis: input.awaitingDiagnosis,
          counts: counts(rows),
          leftOutTasks: slice(leftOutTasks, input),
          evidence: {
            ...pagination,
            trials: details,
            causes: frequencies(details.map((t) => t.diagnosis?.cause)),
            usage: {
              inputTokens: usage(details.map((t) => t.totals.inputTokens)),
              ...(details.some((t) => t.totals.cachedInputTokens != null) && {
                cachedInputTokens: usage(details.map((t) => t.totals.cachedInputTokens ?? null)),
              }),
              outputTokens: usage(details.map((t) => t.totals.outputTokens)),
              costUsd: usage(details.map((t) => t.totals.costUsd)),
            },
          },
        };
      }),
  );

  server.registerTool(
    'compare_runs',
    {
      annotations: read,
      description:
        'Compare two different runs on shared tasks. Uses the API reference direction and planned verdict. Exploratory pairs have no verdict.',
      inputSchema: view.extend({ ...page, a: id, b: id }),
    },
    (input) =>
      tool(async () => {
        if (input.a === input.b) throw Error('Choose two different runs.');
        const params = query(input);
        params.set('a', input.a);
        params.set('b', input.b);
        const { taskChanges, leftOutTasks, ...result } = comparison.parse(
          await call('GET', '/runs/compare?' + params.toString()),
        );
        return {
          ...result,
          taskChanges: slice(taskChanges, input),
          leftOutTasks: slice(leftOutTasks, input),
        };
      }),
  );

  server.registerTool(
    'list_trials',
    {
      annotations: read,
      description:
        'Find trial IDs in one experiment, with totals for the selected config, task, result or category. During execution only progress is available. Requires experiment.view.',
      inputSchema: view.extend({
        ...page,
        experimentId: id,
        configVersionId: id.optional(),
        taskVersionId: id.optional(),
        category: filtersSchema.shape.category,
        countsAs: filtersSchema.shape['counts-as'],
      }),
    },
    (input) =>
      tool(async () => {
        const rows = (await trials(call, input.experimentId, input)).filter(
          (t) =>
            (!input.configVersionId || t.configVersionId === input.configVersionId) &&
            (!input.taskVersionId || t.taskVersionId === input.taskVersionId) &&
            (!input.category || t.category === input.category) &&
            (!input.countsAs ||
              (input.countsAs === 'scored'
                ? t.countsAs === 'passed' || t.countsAs === 'failed'
                : t.countsAs === input.countsAs)),
        );
        const { items, ...pagination } = slice(rows, input);
        return { ...pagination, counts: counts(rows), trials: items };
      }),
  );

  server.registerTool(
    'get_trial',
    {
      annotations: read,
      description:
        'Read trial score, failure diagnosis, final reply, token and cost totals and paged TaskStep grades. Null step means the whole task. Each assessment previews up to five checks and criteria. Requires experiment.view.',
      inputSchema: z.strictObject({ ...page, trialId: id, scoring: view.shape.scoring }),
    },
    (input) => tool(() => evidence(call, input.trialId, input.scoring, input)),
  );
}
