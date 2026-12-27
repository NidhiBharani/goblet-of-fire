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

export async function inspect(input: unknown, gradingUrl: string, problems: Problem[]) {
  const issue = (field: string, message: string) =>
    problems.push({ file: 'task.yaml', field, message });
  const parsed = versionContent.safeParse(input);
  if (!parsed.success) {
    for (const fault of parsed.error.issues) issue(fault.path.join('.'), fault.message);
    return;
  }
  const c = parsed.data;
  if ((c.networkPolicy === 'limited') !== !!c.allowedDomains.length)
    issue('allowedDomains', 'Only Limited needs a list of domains.');
  if (!c.criteria.length && !c.checks.length) issue('checks', 'Give a check or a rubric.');
  if (c.scoring.rule === 'weighted' && !!c.criteria.length !== c.scoring.rubricWeight > 0)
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
  for (const [i, check] of c.checks.entries()) {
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
    'answer.files': [...c.answer.files.map((f) => f.path), ...c.answer.removedFiles],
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
  return c;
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
  const parts = partsOfTask(c);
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
