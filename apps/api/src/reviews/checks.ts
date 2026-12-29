import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { isGradeResult } from '@goblet/contracts';
import { ConflictException } from '@nestjs/common';
import type { Prisma, TaskReview, TaskVersion } from '../generated/prisma/client.js';
import { validationSchema, versionContent, type VersionContent } from '../tasks/task.schema.js';
import { partsOfTask, readContent, snapshot } from '../tasks/versions.js';
import { taskParts } from '../trail/trail.schema.js';
import { consistencySchema } from './label.schema.js';
import {
  checks,
  reviewTargets,
  recordSchema,
  type AppliedChange,
  type CheckOutcome,
  type Evidence,
  type Finding,
  type ReviewCheck,
  type ReviewRecord,
} from './review.schema.js';

const looksAt = {
  prompt: ['question', 'answer'],
  scoring: ['criteria', 'checks', 'reasoning'],
  alignment: ['question', 'criteria', 'checks'],
};
export function changes(previous: TaskVersion, current: TaskVersion) {
  const before = readContent(previous),
    after = readContent(current);
  const old = snapshot(before).partHashes,
    next = snapshot(after).partHashes;
  return taskParts
    .filter((p) => old[p] !== next[p])
    .map((part) => ({ part, old: partsOfTask(before)[part], new: partsOfTask(after)[part] }));
}
export async function carry(
  db: Prisma.TransactionClient,
  previous: TaskVersion,
  version: TaskVersion,
  record: ReviewRecord,
) {
  const earlier = await db.taskReview.findFirst({
    where: { versionId: previous.id, outcome: 'accepted' },
  });
  if (!earlier) return;
  const diff = changes(previous, version);
  const prior = recordSchema.parse(earlier.record);
  for (const check of checks) {
    if (diff.some((d) => looksAt[check].includes(d.part))) continue;
    const answer = prior.answers.find((a) => a.check === check);
    if (answer?.decision === 'keep')
      record.carried.push({ ...answer, fromVersion: previous.number, fromVersionId: previous.id });
    if (check === 'alignment') {
      record.links = prior.links;
      record.requests = prior.requests;
    }
  }
  record.answers = [...record.carried];
}
export function undecided(record: ReviewRecord) {
  return [
    ...checks.filter(
      (check) => !record.ai?.submittedBy && !record.answers.some((a) => a.check === check),
    ),
    ...record.findings.filter((f) => !f.decision).map((f) => f.id + ' ' + f.reason),
  ];
}
export function outcomeOf(
  check: ReviewCheck,
  { mode, state }: Pick<TaskReview, 'mode' | 'state'>,
  record: ReviewRecord,
): CheckOutcome {
  const decision = record.answers.find((a) => a.check === check)?.decision;
  const found = record.findings.filter((f) => f.check === check);
  if (record.ai?.submittedBy && state === 'finished')
    return found.some((f) => f.decision === 'change') ? 'change_requested' : 'no_issue';
  if (mode === 'ai_only') {
    if (state !== 'finished') return 'not_finished';
    if (!found.length) return 'no_issue';
    return found.every((f) => f.decision === 'dismiss') ? 'issue_dismissed' : 'issue_found';
  }
  if (decision === 'change' || found.some((f) => f.decision === 'change'))
    return 'change_requested';
  return decision === 'keep' ? 'approved' : 'not_finished';
}
function flag(check: Finding['check'], reason: string): Finding {
  return { id: randomUUID(), source: 'platform', check, reason, suggestion: null, decision: null };
}
export function rubricProblems(c: Pick<VersionContent, 'criteria'>) {
  return c.criteria.flatMap((x) =>
    !x.passExample.trim() && !x.failExample.trim() ? [x.id + ' has no example.'] : [],
  );
}
export async function scoring(
  db: Prisma.TransactionClient,
  versionId: string | null,
  c: VersionContent,
) {
  const issues = [...c.steps, c].flatMap(rubricProblems);
  if (!versionId) return issues.map((reason) => flag('scoring', reason));
  if ([...c.steps, c].some((a) => a.criteria.length)) {
    const tests = await db.rubricTest.findMany({
      where: { versionId, state: 'completed' },
      select: { consistency: true, step: true },
    });
    const inconsistent = new Set(
      tests.flatMap((t) =>
        consistencySchema
          .parse(t.consistency)
          .inconsistent.map((id) => (t.step ? 'Step ' + String(t.step) + ' / ' + id : id)),
      ),
    );
    for (const id of inconsistent) issues.push(id + ' was marked both ways on the same reply.');
  }
  if ([...c.steps, c].some((a) => a.checks.length)) {
    const validation = validationSchema.parse(
      await db.taskValidation.findUnique({ where: { versionId } }),
    );
    const trials = await db.trialScore.findMany({
      where: { taskVersionId: versionId },
      select: { grade: true },
    });
    for (const t of reviewTargets(c).filter((t) => t.kind === 'check')) {
      const step = t.index < c.steps.length ? t.index + 1 : undefined;
      const results = validation.checks
        .filter((v) => v.step === step)
        .flatMap((v) => v.grade?.checks ?? []);
      for (const { grade } of trials) {
        if (!isGradeResult(grade)) continue;
        const marks = grade.assessments?.find((a) => a.step === (step ?? null))?.grade;
        if (marks) results.push(...marks.checks);
        else if (!grade.assessments && c.steps.length === 1 && !c.checks.length)
          results.push(...grade.checks);
      }
      const outcomes = results.filter((r) => r.name === t.words).map((r) => r.outcome);
      for (const outcome of ['passed', 'failed'] as const)
        if (!outcomes.includes(outcome))
          issues.push(t.id + ' has never ' + outcome + ' in validation or a trial.');
    }
  }
  return issues.map((reason) => flag('scoring', reason));
}
export function alignment(c: VersionContent, record: ReviewRecord, input?: Evidence) {
  const prompts = c.steps.map((s) => s.prompt);
  const targets = reviewTargets(c);
  const sources = (index: number) => {
    const through = prompts.slice(0, index + 1);
    const files = [
      ...c.startingFiles,
      ...c.steps.slice(0, index + 1).flatMap((s) => s.files),
    ].filter((f) => through.some((p) => p.includes(f.path)));
    return { through, files };
  };
  function appears(q: Evidence['requests'][number], index = prompts.length) {
    const { through, files } = sources(index);
    return q.file === null
      ? through.some((p) => p.includes(q.words))
      : files.some((f) => f.path === q.file && f.content.includes(q.words));
  }
  const inferred = targets.flatMap<Evidence['links'][number]>(({ index, ...t }) => {
    const { through, files } = sources(index);
    if (through.some((p) => p.includes(t.words))) return [{ ...t, file: null }];
    const file = files.find((f) => f.content.includes(t.words));
    return file ? [{ ...t, file: file.path }] : [];
  });
  const requests = prompts.flatMap((prompt) =>
    prompt
      .split(/(?:[.!?;]\s+|\n+|\s+and\s+)/i)
      .map((s) => s.replace(/\[canned-model: [^\]]+\]/g, '').trim())
      .filter(Boolean)
      .map((words) => ({ file: null, words })),
  );
  const proposed =
    input ??
    (record.links.length || record.requests.length ? record : { links: inferred, requests });
  record.links = proposed.links.filter((l) =>
    targets.some((t) => t.kind === l.kind && t.id === l.id && appears(l, t.index)),
  );
  record.requests = proposed.requests.filter((q) => appears(q));
  if (!record.requests.length) record.requests = requests;
  const earlier = record.findings.filter((f) => f.source === 'platform' && f.check === 'alignment');
  record.findings = record.findings.filter((f) => !earlier.includes(f));
  // What still stands keeps the decision the reviewer already made on it.
  const report = (reason: string) =>
    record.findings.push(earlier.find((f) => f.reason === reason) ?? flag('alignment', reason));
  for (const t of targets)
    if (!record.links.some((l) => l.id === t.id && l.kind === t.kind))
      report(t.kind + ' ' + t.id + ' has no verified link to the question.');
  for (const q of record.requests)
    if (
      !record.links.some(
        (l) => l.file === q.file && (q.words.includes(l.words) || l.words.includes(q.words)),
      )
    )
      report('No grader scores “' + q.words + '”' + (q.file ? ' in ' + q.file : '') + '.');
}
/** The reviewer shows which words ask for a criterion or a check. */
export function addLink(c: VersionContent, record: ReviewRecord, l: Evidence['links'][number]) {
  const same = (o: typeof l) =>
    o.kind === l.kind && o.id === l.id && o.file === l.file && o.words === l.words;
  if (record.links.some(same)) return;
  alignment(c, record, { links: [...record.links, l], requests: record.requests });
  if (!record.links.some(same))
    throw new ConflictException(
      'These words are not in ' + (l.file ?? 'the prompt') + '. Copy them exactly.',
    );
}
export function applyChange(content: unknown, s: NonNullable<Finding['suggestion']>) {
  const parts = partsOfTask(versionContent.parse(content));
  let matches = 0;
  function replace(v: unknown): unknown {
    if (typeof v === 'string' && s.old && v.includes(s.old)) {
      matches += v.split(s.old).length - 1;
      return v.replace(s.old, () => s.new);
    }
    if (Array.isArray(v)) return v.map(replace);
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, value]) => [k, replace(value)]));
    return v;
  }
  const value = parts[s.part];
  let updated: unknown;
  if (typeof value !== 'string' && JSON.stringify(value) === s.old) {
    try {
      updated = JSON.parse(s.new);
      matches = 1;
    } catch {
      throw new ConflictException('The replacement must be valid JSON.');
    }
  } else updated = replace(value);
  if (matches !== 1)
    throw new ConflictException('The suggestion needs one exact match in the draft.');
  // A proposed whole-part replacement must keep the same number of instructions.
  const part = z.looseObject({
    steps: z.array(z.record(z.string(), z.unknown())).length(parts.question.steps.length),
  });
  const changed = part.safeParse(updated);
  if (!changed.success) throw new ConflictException('The suggested change needs editing.');
  const next = Object.values({ ...parts, [s.part]: changed.data });
  const merged: Record<string, unknown> = {};
  const steps = parts.question.steps.map(() => ({}));
  for (const { steps: updates, ...task } of next) {
    Object.assign(merged, task);
    for (const [i, item] of steps.entries()) Object.assign(item, updates[i]);
  }
  const parsed = versionContent.safeParse({ ...merged, steps });
  if (!parsed.success) throw new ConflictException('The suggested change needs editing.');
  return { ...parsed.data, sessions: parsed.data.steps.map(({ prompt }) => ({ prompt })) };
}

/**
 * Puts one requested change into the draft. Where another change already replaced the same words,
 * this one takes its place, so its text does not end up inside the other's.
 */
export function applyRequested(
  draft: unknown,
  record: ReviewRecord,
  { path, part, old, new: text }: AppliedChange,
) {
  const others = record.applied.filter((a) => a.path !== path);
  const standing = others.findLast((a) => a.part === part && a.old === old);
  let content: VersionContent | undefined;
  if (standing)
    try {
      content = applyChange(draft, { part, old: standing.new, new: text });
    } catch {
      // The author has since written something else there.
    }
  content ??= applyChange(draft, { part, old, new: text });
  record.applied = [...others, { path, part, old, new: text }];
  return content;
}
