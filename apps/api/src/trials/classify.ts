import {
  isGradeResult,
  parseTraceEvent,
  parseTrialOutput,
  type TraceEvent,
} from '@goblet/contracts';
import { contentHash } from '../content-hash.js';
import { configSettingsSchema } from '../configs/config.schema.js';
import type { Prisma } from '../generated/prisma/client.js';
import { readContent } from '../tasks/versions.js';
import type { Category } from './failures.schema.js';
import { trialTermsSchema } from './trial.schema.js';

const refused =
  /unknown tool|no such tool|tool ["'][^"']+["'] does not exist|tool .*not (?:found|available|registered)|invalid (?:tool )?(?:arguments?|parameters?|input)|validation (?:failed|error)|required (?:parameter|argument)|arguments? .*refused|missing required|invalid json/i;

export async function evidenceFor(db: Prisma.TransactionClient, trialId: string) {
  const trial = await db.trial.findUniqueOrThrow({
    where: { id: trialId },
    include: {
      configVersion: { select: { settings: true } },
      taskVersion: true,
      attempts: {
        take: 1,
        orderBy: { number: 'desc' },
        include: { trace: { orderBy: { position: 'asc' } } },
      },
    },
  });
  const last = trial.attempts[0];
  const events = last?.trace.map((t) => parseTraceEvent(t.event)) ?? [];
  const configured =
    trialTermsSchema.nullable().parse(trial.terms)?.stepBudget ??
    configSettingsSchema.parse(trial.configVersion.settings).stepBudget;
  const task = readContent(trial.taskVersion);
  const budget = Math.min(configured, task.limits.steps ?? Infinity);
  function classify(ending: string, stored: unknown, output: unknown): Category {
    if (ending === 'failed_harness_crash') return 'harness_crash';
    const results = new Map(
      events.flatMap((e) => (e.type === 'tool_result' ? [[e.call_id, e] as const] : [])),
    );
    const repeats = new Map<string, number>();
    let invalid = 0,
      lastInvalid = false,
      steps = 0;
    for (const e of events) {
      if (e.type === 'model_call') steps++;
      if (e.type !== 'tool_call') continue;
      const r = results.get(e.call_id);
      lastInvalid = !!r?.failed && refused.test(r.output);
      if (lastInvalid) invalid++;
      if (!r) continue;
      const key = contentHash({
        tool: e.tool,
        arguments: e.arguments,
        output: r.output,
        failed: r.failed,
      });
      const count = (repeats.get(key) ?? 0) + 1;
      if (count >= 3) return 'loop';
      repeats.set(key, count);
    }
    if (ending === 'failed_out_of_budget' || events.some((e) => e.type === 'limit_reached'))
      return 'limit_reached';
    if (lastInvalid || invalid >= 3) return 'invalid_tool_arguments';
    const saved = output ? parseTrialOutput(output) : null;
    const boundaries = [
      { rule: task, left: saved },
      ...(saved?.steps ?? []).map((left) => ({ rule: task.steps[left.position - 1], left })),
    ];
    if (
      steps * 4 < budget &&
      boundaries.some(({ rule, left }) =>
        rule?.checks.some((check) => {
          if (check.type.startsWith('final_answer')) return !left?.final_answer?.trim();
          if (!('path' in check) || check.type === 'file_absent') return false;
          if (left?.removed_files.includes(check.path)) return true;
          const file =
            left?.changed_files.find((f) => f.path === check.path) ??
            task.startingFiles.find((f) => f.path === check.path);
          return !file || file.content?.trim() === '';
        }),
      )
    )
      return 'stopped_early';
    if (isGradeResult(stored)) {
      const votes = new Set(
        stored.checks.flatMap((c) =>
          c.outcome === 'could_not_run' ? [] : [c.outcome === 'passed'],
        ),
      );
      for (const row of stored.assessments ?? [])
        if (row.grade?.rubric_result) votes.add(row.grade.rubric_result.passed);
      if (votes.size > 1) return 'graders_disagree';
    }
    return 'unknown';
  }
  return { events, classify, last };
}

/** Older trials have no rule row. Backfill from their original evidence on first use. */
export async function backfill(db: Prisma.TransactionClient, trialId: string) {
  const { classify, last } = await evidenceFor(db, trialId);
  const score = await db.trialScore.findUnique({
    where: { trialId_number: { trialId, number: 1 } },
  });
  const ending = score?.ending ?? last?.ending;
  if (!ending?.startsWith('failed_')) return;
  await db.failureLabel.createMany({
    data: [
      {
        trialId,
        category: classify(ending, score?.grade, last?.output),
        source: 'rule',
        evidence: [],
      },
    ],
    skipDuplicates: true,
  });
}

export function timeline(events: TraceEvent[], ended: boolean) {
  let step = 0;
  const steps = events.flatMap((event, i) =>
    event.type === 'model_call'
      ? [
          {
            position: i + 1,
            step: ++step,
            time: event.time,
            inputTokens: event.input_tokens,
            ...(event.cached_input_tokens != null && {
              cachedInputTokens: event.cached_input_tokens,
            }),
            outputTokens: event.output_tokens,
          },
        ]
      : [],
  );
  const cutOff =
    ended &&
    (events.findLast((e) => e.type === 'session_started' || e.type === 'session_ended')?.type !==
      'session_ended' ||
      events.some(
        (e) =>
          (e.type === 'model_call' && e.ending === 'cancelled') ||
          (e.type === 'session_ended' && (e.reason === 'error' || e.reason === 'cancelled')),
      ));
  return { steps, cutOffAfter: cutOff ? events.length : null };
}
