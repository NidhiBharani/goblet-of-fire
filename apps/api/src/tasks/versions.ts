import { UnprocessableEntityException } from '@nestjs/common';
import { isWorkspacePath, parseCheck } from '@goblet/contracts';
import { z } from 'zod';
import { contentHash } from '../content-hash.js';
import { toJson } from '../database/to-json.js';
import type { TaskVersion, Prisma } from '../generated/prisma/client.js';
import { callInternal } from '../orchestrator/internal-call.js';
import { versionContent, type VersionContent } from './task.schema.js';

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
export async function inspect(input: unknown, gradingUrl: string, problems: Problem[]) {
  const issue = (field: string, message: string) =>
    problems.push({ file: 'task.yaml', field, message });
  const parsed = versionContent.safeParse(input);
  if (!parsed.success) {
    for (const fault of parsed.error.issues) issue(fault.path.join('.'), plain(fault));
  }
  // A bad field must not hide independent problems elsewhere in a folder.
  const raw = z.record(z.string(), z.unknown()).safeParse(input).data ?? {};
  const shape = versionContent.shape;
  const checks = z.array(z.unknown()).safeParse(raw.checks).data ?? [];
  const validChecks = checks.flatMap((value, index) => {
    const checked = shape.checks.unwrap().element.safeParse(value);
    return checked.success ? [{ index, check: checked.data }] : [];
  });
  const c = parsed.data ?? {
    checks: validChecks.map((v) => v.check),
    criteria: shape.criteria.safeParse(raw.criteria).data ?? [],
    scoring: shape.scoring.safeParse(raw.scoring).data,
    startingFiles: shape.startingFiles.safeParse(raw.startingFiles).data ?? [],
    answer: shape.answer.safeParse(raw.answer).data,
    networkPolicy: shape.networkPolicy.safeParse(raw.networkPolicy).data,
    allowedDomains: shape.allowedDomains.safeParse(raw.allowedDomains).data,
  };
  if (
    c.networkPolicy &&
    c.allowedDomains &&
    (c.networkPolicy === 'limited') !== !!c.allowedDomains.length
  )
    issue('allowedDomains', 'Only Limited needs a list of domains.');
  if (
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
  const patterns: string[] = [];
  const positions: number[] = [];
  for (const { index: i, check } of validChecks) {
    if (!check.name.trim()) issue(`checks.${String(i)}.name`, 'Give a name.');
    if (check.type === 'final_answer_matches') {
      patterns.push(check.pattern);
      positions.push(i);
    }
    if (check.type === 'unit_tests') {
      unique(
        check.test_files.map((f) => f.path),
        `checks.${String(i)}.test_files`,
      );
      if (!check.command.trim()) issue(`checks.${String(i)}.command`, 'Give a command.');
      for (const f of check.test_files)
        if (c.startingFiles.some((s) => s.path === f.path))
          issue('startingFiles', 'A hidden test cannot be a starting file.');
    }
  }
  for (const [field, paths] of Object.entries({
    startingFiles: c.startingFiles.map((f) => f.path),
    'answer.files': c.answer
      ? [...c.answer.files.map((f) => f.path), ...c.answer.removedFiles]
      : [],
  })) {
    unique(paths, field);
    if (paths.some((p) => !isWorkspacePath(p) || p.includes('\\')))
      issue(field, 'Use paths inside the workspace.');
  }
  if (patterns.length) {
    const result = await callInternal('Grading', new URL('/patterns', gradingUrl).href, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ patterns }),
    });
    for (const n of z.array(z.int()).parse(await result.json()))
      issue(`checks.${String(positions[n])}.pattern`, 'Pattern does not compile.');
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
export function partsOfTask(c: VersionContent) {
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
  } = c;
  const checks = c.checks.map((check) => parseCheck({ weight: 1, required: false, ...check }));
  return {
    question: { sessions, startingFiles, networkPolicy, allowedDomains, limits },
    reasoning,
    answer,
    criteria: { criteria, passMark, scoring },
    checks,
  };
}
export function snapshot(c: VersionContent) {
  const parts = partsOfTask({ ...c, sessions: c.steps.map(({ prompt }) => ({ prompt })) });
  const {
    question: { sessions, startingFiles, networkPolicy, allowedDomains, limits },
    reasoning,
    answer,
    criteria: { criteria, passMark, scoring },
    checks,
  } = parts;
  const partHashes = Object.fromEntries(
    Object.entries(parts).map(([k, v]) => [k, contentHash({ value: v })]),
  );
  return {
    sessions,
    stepData: c.steps.map(toJson),
    steps: {
      create: c.steps.map((step, i) => ({
        ...step,
        position: i + 1,
        files: step.files.map(toJson),
        checks: step.checks.map(toJson),
        answer: toJson(step.answer),
        scoring: toJson(step.scoring),
      })),
    },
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
    checks: checks.map(toJson),
    question: sessions[0]?.prompt ?? '',
    partHashes,
    contentHash: contentHash(parts),
  };
}
export async function lockTask(tx: Prisma.TransactionClient, id: string) {
  await tx.$executeRaw`SELECT 1 FROM "Task" WHERE id=${id}::uuid FOR UPDATE`;
}
