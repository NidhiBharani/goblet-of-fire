import { UnprocessableEntityException } from '@nestjs/common';
import { isWorkspacePath, parseCheck } from '@goblet/contracts';
import { z } from 'zod';
import { contentHash } from '../content-hash.js';
import { toJson } from '../database/to-json.js';
import type { TaskVersion, Prisma } from '../generated/prisma/client.js';
import { callInternal } from '../orchestrator/internal-call.js';
import {
  taskStepSchema,
  versionContent,
  type Measure,
  type VersionContent,
} from './task.schema.js';

export interface Problem {
  file: string;
  field: string;
  message: string;
}
export function refuse(problems: Problem[]): never {
  throw new UnprocessableEntityException({ problems });
}

/** A limit that a value misses, in words. What a schema says itself stays as it is. */
function plain(fault: z.core.$ZodIssue): string {
  const { message } = fault;
  if (fault.code === 'too_small' && message.startsWith('Too small')) {
    if (fault.origin === 'string') return 'Give a value.';
    if (fault.origin === 'array') return `Give at least ${String(fault.minimum)}.`;
    return `Use ${fault.inclusive ? 'at least' : 'more than'} ${String(fault.minimum)}.`;
  }
  if (fault.code === 'too_big' && message.startsWith('Too big'))
    return `Use ${fault.inclusive ? 'at most' : 'less than'} ${String(fault.maximum)}.`;
  return message;
}
export async function inspect(
  input: unknown,
  gradingUrl: string,
  problems: Problem[],
  measures?: Measure,
) {
  const issue = (field: string, message: string) =>
    problems.push({ file: 'task.yaml', field, message });
  const parsed = versionContent.safeParse(input);
  if (!parsed.success) {
    for (const fault of parsed.error.issues) issue(fault.path.join('.'), plain(fault));
  }
  // A bad field must not hide independent problems elsewhere in a folder.
  const raw = z.record(z.string(), z.unknown()).safeParse(input).data ?? {};
  const shape = versionContent.shape;
  const network = shape.networkPolicy.safeParse(raw.networkPolicy).data;
  const domains = shape.allowedDomains.safeParse(raw.allowedDomains).data;
  if (network && domains && (network === 'limited') !== !!domains.length)
    issue('allowedDomains', 'Only Limited needs a list of domains.');
  const files = shape.startingFiles.safeParse(raw.startingFiles).data ?? [];
  const steps = z.array(z.unknown()).safeParse(raw.steps).data ?? [];
  const inputs = new Map<string, string>();
  for (const f of files) inputs.set(f.path, 'startingFiles');
  const patterns: string[] = [];
  const positions: string[] = [];
  const records = steps.map((item, i) => {
    const step = z.record(z.string(), z.unknown()).safeParse(item).data ?? {};
    for (const file of taskStepSchema.shape.files.safeParse(step.files).data ?? [])
      inputs.set(file.path, 'steps.' + String(i) + '.files');
    return step;
  });
  let previous = 1;
  for (const [i, step] of records.entries()) {
    const prefix = 'steps.' + String(i) + '.';
    const session = taskStepSchema.shape.session.safeParse(step.session).data;
    if (session !== undefined) {
      if (session !== previous && (!i || session !== previous + 1))
        issue(prefix + 'session', 'Start at session 1, then continue or start the next session.');
      if (i && session !== previous && measures === 'memory' && step.resetWorkspace !== true)
        issue(prefix + 'resetWorkspace', 'Memory tasks must reset the workspace between sessions.');
      previous = session;
    }
    const stepLimits = taskStepSchema.shape.limits.safeParse(step.limits).data;
    const shared = shape.limits.safeParse(raw.limits).data;
    for (const key of ['steps', 'minutes'] as const) {
      const maximum = shared?.[key],
        value = stepLimits?.[key];
      if (maximum != null && value != null && value > maximum)
        issue(prefix + 'limits.' + key, 'Use at most the shared task limit.');
    }
    assess(step, prefix);
  }
  assess(raw, '');
  function assess(raw: Record<string, unknown>, prefix: string) {
    const issue = (field: string, message: string) =>
      problems.push({ file: 'task.yaml', field: prefix + field, message });
    const checks = z.array(z.unknown()).safeParse(raw.checks).data ?? [];
    const validChecks = checks.flatMap((value, index) => {
      const checked = shape.checks.unwrap().element.safeParse(value);
      return checked.success ? [{ index, check: checked.data }] : [];
    });
    const c = {
      checks: validChecks.map((v) => v.check),
      criteria: shape.criteria.safeParse(raw.criteria).data ?? [],
      scoring: shape.scoring.safeParse(raw.scoring).data,
      startingFiles: prefix ? (taskStepSchema.shape.files.safeParse(raw.files).data ?? []) : files,
      answer: shape.answer.safeParse(raw.answer).data,
    };
    if (
      (prefix || c.criteria.length || c.checks.length) &&
      c.answer &&
      !c.answer.finalAnswer?.trim() &&
      !c.answer.files.length &&
      !c.answer.removedFiles.length
    )
      issue('answer', 'Give a reference answer or a reference file change.');
    if (
      prefix &&
      !c.criteria.length &&
      !c.checks.length &&
      !checks.length &&
      shape.criteria.safeParse(raw.criteria).success
    )
      issue('checks', 'Give a check or a rubric.');
    if (c.scoring?.rule === 'weighted' && !!c.criteria.length !== c.scoring.rubricWeight > 0)
      issue('scoring.rubricWeight', 'Give the rubric a positive weight only when present.');
    function unique(values: string[], field: string) {
      const seen = new Set<string>();
      for (const v of values) {
        if (seen.has(v)) issue(field, 'Repeated value: ' + v);
        seen.add(v);
      }
    }
    unique(
      c.criteria.map((x) => x.id),
      'criteria.id',
    );
    unique(
      c.checks.map((x) => x.name.trim()),
      'checks.name',
    );

    for (const { index: i, check } of validChecks) {
      if (!check.name.trim()) issue(`checks.${String(i)}.name`, 'Give a name.');
      if (check.type === 'final_answer_matches') {
        patterns.push(check.pattern);
        positions.push(prefix + 'checks.' + String(i) + '.pattern');
      }
      if (check.type === 'unit_tests') {
        unique(
          check.test_files.map((f) => f.path),
          `checks.${String(i)}.test_files`,
        );
        if (!check.command.trim()) issue(`checks.${String(i)}.command`, 'Give a command.');
        for (const f of check.test_files) {
          const field = inputs.get(f.path);
          if (field)
            problems.push({
              file: 'task.yaml',
              field,
              message: 'A hidden test cannot be a starting file.',
            });
        }
      }
    }
    for (const [field, paths] of Object.entries({
      [prefix ? 'files' : 'startingFiles']: c.startingFiles.map((f) => f.path),
      'answer.files': c.answer
        ? [...c.answer.files.map((f) => f.path), ...c.answer.removedFiles]
        : [],
    })) {
      unique(paths, field);
      if (paths.some((p) => !isWorkspacePath(p) || p.includes('\\')))
        issue(field, 'Use paths inside the workspace.');
    }
  }
  if (patterns.length) {
    const result = await callInternal('Grading', new URL('/patterns', gradingUrl).href, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ patterns }),
    });
    for (const n of z.array(z.int()).parse(await result.json()))
      issue(positions[n] ?? 'checks', 'Pattern does not compile.');
  }
  return parsed.data;
}

export function readContent(v: TaskVersion) {
  const {
    sessions,
    startingFiles,
    networkPolicy,
    allowedDomains,
    limits,
    reasoning,
    answer,
    criteria,
    passMark,
    scoring,
    checks,
  } = v;
  return versionContent.parse({
    steps: v.stepData,
    taskWeight: v.taskWeight,
    overallPassMark: v.overallPassMark,
    sessions,
    startingFiles,
    networkPolicy,
    allowedDomains,
    limits,
    reasoning,
    answer,
    criteria,
    passMark,
    scoring,
    checks,
  });
}
function normalizedChecks({ checks }: Pick<VersionContent, 'checks'>) {
  return checks.map((check) => parseCheck({ weight: 1, required: false, ...check }));
}

/** Keep execution inputs separate from changes that only require new marks. */
export function partsOfTask(c: VersionContent) {
  const {
    steps,
    startingFiles,
    networkPolicy,
    allowedDomains,
    limits,
    reasoning,
    answer,
    criteria,
    passMark,
    scoring,
    taskWeight,
    overallPassMark,
  } = c;
  return {
    question: {
      startingFiles,
      networkPolicy,
      allowedDomains,
      limits,
      steps: steps.map(({ prompt, session, resetWorkspace, files, limits }) => ({
        prompt,
        session,
        resetWorkspace,
        files,
        limits,
      })),
    },
    reasoning: { reasoning, steps: steps.map(({ reasoning }) => ({ reasoning })) },
    answer: { answer, steps: steps.map(({ answer }) => ({ answer })) },
    criteria: {
      criteria,
      passMark,
      scoring,
      steps: steps.map(({ criteria, passMark, scoring }) => ({ criteria, passMark, scoring })),
    },
    checks: {
      checks: normalizedChecks(c),
      taskWeight,
      overallPassMark,
      steps: steps.map((step) => ({
        checks: normalizedChecks(step),
        weight: step.weight,
        required: step.required,
        stopOnFailure: step.stopOnFailure,
      })),
    },
  };
}
export function snapshot(c: VersionContent) {
  const parts = partsOfTask(c);
  const {
    startingFiles,
    networkPolicy,
    allowedDomains,
    limits,
    reasoning,
    answer,
    criteria,
    passMark,
    scoring,
  } = c;
  const sessions = c.steps.map(({ prompt }) => ({ prompt }));
  const partHashes = Object.fromEntries(
    Object.entries(parts).map(([k, v]) => [k, contentHash({ value: v })]),
  );
  return {
    sessions,
    stepData: c.steps.map((step) => toJson({ ...step, checks: normalizedChecks(step) })),
    taskWeight: c.taskWeight,
    overallPassMark: c.overallPassMark,
    startingFiles: startingFiles.map(toJson),
    networkPolicy,
    allowedDomains,
    limits,
    reasoning,
    answer: toJson(answer),
    criteria,
    passMark,
    scoring: toJson(scoring),
    checks: parts.checks.checks.map(toJson),
    question: sessions[0]?.prompt ?? '',
    partHashes,
    contentHash: contentHash(parts),
  };
}
export async function lockTask(tx: Prisma.TransactionClient, id: string) {
  await tx.$executeRaw`SELECT 1 FROM "Task" WHERE id=${id}::uuid FOR UPDATE`;
}

/** New trials and plans require both the task and its owning set to be available. */
export function availableTask(projectId: string) {
  return {
    projectId,
    archivedAt: null,
    disabled: false,
    taskSet: { archivedAt: null, disabled: false },
  };
}
