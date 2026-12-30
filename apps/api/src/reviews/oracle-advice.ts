import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { covers } from '../access/access.guard.js';
import { platformGrants, projectGrants, type Caller } from '../access/caller.js';
import type { TaskDraft, TaskReview, TaskVersion } from '../generated/prisma/client.js';
import { versionContent, type VersionContent } from '../tasks/task.schema.js';
import { snapshot } from '../tasks/versions.js';
import { alignment, applyChange, scoring } from './checks.js';
import { aiResult, recordSchema, type ReviewRecord } from './review.schema.js';
import type { oracleReviewInput } from './oracle-input.js';
import { authors } from './reviews.js';
import type { Tx } from '../database/database.js';

const draftAdvice = recordSchema.extend({ contentHash: z.string() });
type Submission = z.infer<typeof oracleReviewInput>;

/** Every draft editing route can change the same row. Tie feedback to the inspected content. */
export function currentAdvice(draft: TaskDraft) {
  if (!draft.oracleAdvice) return null;
  const feedback = draftAdvice.parse(draft.oracleAdvice);
  const current = versionContent.safeParse(draft.content);
  return current.success && feedback.contentHash === snapshot(current.data).contentHash
    ? feedback
    : null;
}

export function latestAdvice(db: Tx, projectId: string, versionId: string) {
  return db.taskReview.findFirst({
    where: { projectId, versionId, state: 'advisory' },
    orderBy: { id: 'desc' },
    select: { id: true },
  });
}

/** A reviewer can act directly or complete an assigned review, never take another person's place. */
export async function options(
  db: Tx,
  projectId: string,
  caller: Caller,
  row:
    | TaskDraft
    | (TaskVersion & { state: { state: string } | null; validation: { state: string } | null }),
) {
  const actions: Submission['action'][] = [];
  if ('content' in row) return { actions: ['feedback'], active: null, independent: false };
  const { authorId: ownerId, id: versionId } = row;
  const grants = { ...projectGrants(caller, projectId), ...platformGrants(caller) };
  const independent =
    covers(grants['task.review'], caller, { projectId, ownerId }) &&
    !(await authors(db, row)).has(caller.id);
  if (independent || caller.admin || (ownerId === caller.id && grants['task.edit'] === 'yes'))
    actions.push('feedback');
  const active =
    row.state?.state === 'in_review'
      ? await db.taskReview.findFirst({
          where: {
            versionId,
            projectId,
            state: { in: ['open', 'ai_failed', 'ai_running', 'declined'] },
          },
        })
      : null;
  const assigned =
    active &&
    (active.state === 'open' || active.state === 'ai_failed') &&
    (!active.reviewerId || active.reviewerId === caller.id);
  if (independent && (row.state?.state === 'draft' || assigned)) {
    actions.push('request_changes');
    if (row.validation?.state === 'passed') actions.push('accept');
  }
  return { actions, active, independent };
}

export function authorize(
  { actions, independent, active }: Awaited<ReturnType<typeof options>>,
  action: Submission['action'],
  privateDraft: boolean,
) {
  if (actions.includes(action)) return;
  if (privateDraft) throw new ConflictException('Save a task version before deciding a review.');
  if (!independent) throw new ForbiddenException('An independent reviewer is required.');
  if (active?.reviewerId)
    throw new ConflictException(
      'Only the assigned reviewer may decide this review once validation passes.',
    );
  throw new ConflictException(
    'Only a draft or an assigned review can receive a decision. Acceptance requires passed validation.',
  );
}

export async function makeAdvice(
  db: Tx,
  caller: Caller,
  task: VersionContent,
  validatedVersionId: string | null,
  input: Submission,
  active: TaskReview | null,
) {
  const parsed = aiResult.safeParse(input);
  if (!parsed.success)
    throw new BadRequestException(parsed.error.issues.map((issue) => issue.message));
  const { prompt, scoring: assessment, alignment: coverage, findings } = parsed.data;
  const prior = active && input.action !== 'feedback' ? recordSchema.parse(active.record) : null;
  const record = recordSchema.parse({
    ...prior,
    ...(prior?.ai ? { priorAi: prior.ai } : {}),
    ai: {
      model: 'Oracle',
      submittedBy: { id: caller.id, name: caller.name },
      realModel: null,
      judgeCalibrated: false,
      at: new Date().toISOString(),
      durationMs: null,
      costUsd: null,
      answers: { prompt, scoring: assessment, alignment: coverage },
    },
  });
  if (!prior) record.findings = await scoring(db, validatedVersionId, task);
  alignment(task, record, parsed.data);
  const unverified = parsed.data.requests.some(
    (q, i) => record.requests[i]?.file !== q.file || record.requests[i].words !== q.words,
  );
  if (unverified || record.links.length !== parsed.data.links.length)
    throw new ConflictException(
      'Copy the exact target IDs and request quotes from the task and its named files.',
    );
  for (const decision of input.keep ?? []) {
    const found = record.findings.find((f) => f.id === decision.findingId);
    if (!prior || !found || found.decision)
      throw new ConflictException('Choose an undecided finding in the assigned review.');
    found.decision = 'keep';
    found.decisionReason = decision.reason;
  }
  for (const finding of findings) {
    // A returned change has an Apply button in Goblet. Check it against this exact version first.
    if (input.action === 'request_changes') applyChange(task, finding.suggestion);
    record.findings.push({ ...finding, source: 'oracle', id: randomUUID(), decision: null });
  }
  if (input.action !== 'feedback') decide(record, input.action);
  return record;
}

/** An explicit acceptance must match all three checks, including existing unresolved findings. */
function decide(record: ReviewRecord, action: 'accept' | 'request_changes') {
  for (const finding of record.findings) finding.decision ??= 'change';
  const changes = record.findings.filter((f) => f.decision === 'change');
  const needsEdit = changes.length || record.answers.some((a) => a.decision === 'change');
  if (action === 'accept' && needsEdit)
    throw new ConflictException(
      'Resolve the requested changes before acceptance. ' + changes.map((f) => f.reason).join(' '),
    );
  if (action === 'request_changes' && !needsEdit)
    throw new ConflictException('Include at least one finding with a reason and suggested change.');
}
