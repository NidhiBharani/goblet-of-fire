import { covers } from '../access/access.guard.js';
import { recordActivity } from '../platform/activity.js';
import { granting } from '../platform/roles.js';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { platformGrants, projectGrants, type Caller } from '../access/caller.js';
import { toJson } from '../database/to-json.js';
import { Emails } from '../email/emails.js';
import type { Prisma, TaskReview, TaskVersion } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { z } from 'zod';
import { taskParts } from '../trail/trail.schema.js';
import { lockTask, readContent, snapshot } from '../tasks/versions.js';
import { changes, outcomeOf, undecided } from './checks.js';
import { aiFailed } from './label.schema.js';
import { inUseStates, versionLabel } from './labels.js';
import {
  checks,
  recordSchema,
  reviewModeSchema,
  type ReviewRecord,
  type ReviewSummary,
  type ReviewDetail,
  type Reviewers,
} from './review.schema.js';

export type Db = Prisma.TransactionClient;
export type Address = { projectId: string; reviewId: string };
// Follow the base of each draft, including restores. Only the first change
// encountered going backwards introduced the current value of that part.
export async function authors(db: Db, v: TaskVersion) {
  const rows = await db.taskVersion.findMany({
    where: { taskId: v.taskId, number: { lte: v.number } },
    orderBy: { number: 'asc' },
    select: {
      id: true,
      number: true,
      authorId: true,
      savedById: true,
      startedFromId: true,
      partHashes: true,
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const people = new Set([v.authorId, v.savedById ?? v.authorId]);
  const pending = new Set(taskParts);
  const hashes = z.record(z.string(), z.string());
  const stored = hashes.parse(v.partHashes);
  const current = taskParts.every((part) => stored[part])
    ? stored
    : snapshot(readContent(v)).partHashes;
  const byNumber = new Map(rows.map((row) => [row.number, row]));
  let row = byId.get(v.id);
  while (row && pending.size) {
    const base: (typeof rows)[number] | undefined = row.startedFromId
      ? byId.get(row.startedFromId)
      : byNumber.get(row.number - 1);
    if (base && base.number >= row.number) throw new Error('Invalid task version ancestry.');
    let previous = hashes.parse(base?.partHashes ?? {});
    // Versions saved before part hashes were introduced have an empty object.
    if (base && taskParts.some((part) => !previous[part])) {
      const legacy = await db.taskVersion.findUniqueOrThrow({ where: { id: base.id } });
      previous = snapshot(readContent(legacy)).partHashes;
    }
    for (const part of pending) {
      if (previous[part] === current[part]) continue;
      people.add(row.authorId);
      if (row.savedById) people.add(row.savedById);
      pending.delete(part);
    }
    row = base;
  }
  return people;
}
export async function eligible(
  db: Db,
  projectId: string,
  v: TaskVersion,
  authorId = v.authorId,
): Promise<Reviewers> {
  const excluded = await authors(db, v);
  excluded.add(authorId);
  const reviewers = await db.account.findMany({
    where: {
      deactivatedAt: null,
      emailConfirmedAt: { not: null },
      id: { notIn: [...excluded] },
      OR: [
        { admin: true },
        {
          roles: {
            some: { projectId, role: { in: ['reviewer', ...(await granting(db, 'task.review'))] } },
          },
        },
      ],
    },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  return { reviewers, message: reviewers.length ? null : 'Ask an admin to add another reviewer.' };
}
export async function choose(
  db: Db,
  projectId: string,
  v: TaskVersion,
  authorId: string,
  id?: string | null,
) {
  const { reviewers, message } = await eligible(db, projectId, v, authorId);
  if (!id || !reviewers.some((p) => p.id === id))
    throw new ConflictException(
      message ?? 'Choose an eligible reviewer who did not edit this version.',
    );
  return id;
}
export async function notify(db: Db, url: string, r: TaskReview, id: string, intro: string) {
  const { email } = await db.account.findUniqueOrThrow({ where: { id }, select: { email: true } });
  const link = new URL('/projects/' + r.projectId + '/reviews/' + r.id, url);
  await Emails.queue(db, {
    projectId: r.projectId,
    to: email,
    kind: r.authorId === id ? 'review_outcome' : 'review_request',
    intro,
    text: link.href,
  });
}
export async function findReview(db: Db, { projectId, reviewId: id }: Address, lock = false) {
  const row = isId(id) && (await db.taskReview.findUnique({ where: { id, projectId } }));
  if (!row) throw new NotFoundException();
  if (!lock) return row;
  await lockTask(db, row.taskId);
  return db.taskReview.findUniqueOrThrow({ where: { id } });
}
async function person(db: Db, id: string) {
  return (await db.account.findUniqueOrThrow({ where: { id }, select: { name: true } })).name;
}
export async function summary(db: Db, r: TaskReview, caller: Caller): Promise<ReviewSummary> {
  const { task, number } = await db.taskVersion.findUniqueOrThrow({
    where: { id: r.versionId },
    select: {
      number: true,
      task: { select: { key: true, name: true, taskSet: { select: { id: true, name: true } } } },
    },
  });
  const {
    id,
    versionId,
    taskId,
    authorId,
    reviewerId,
    state,
    mode,
    outcome,
    createdAt,
    updatedAt,
  } = r;
  return {
    id,
    versionId,
    taskId,
    authorId,
    reviewerId,
    state,
    mode: reviewModeSchema.parse(mode),
    outcome,
    number,
    assignedAt: recordSchema.parse(r.record).reassignedAt ?? createdAt.toISOString(),
    key: task.key,
    name: task.name,
    taskSetId: task.taskSet.id,
    taskSetName: task.taskSet.name,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    author: await person(db, authorId),
    reviewer: reviewerId ? await person(db, reviewerId) : null,
    mine: reviewerId === caller.id,
  };
}
/** With no accepted version to compare with, the last one that was sent back. */
async function returnedBefore(db: Db, { taskId, number }: TaskVersion) {
  return db.taskVersion.findFirst({
    where: { taskId, number: { lt: number }, state: { state: 'changes_requested' } },
    orderBy: { number: 'desc' },
  });
}
export async function detail(db: Db, r: TaskReview, caller: Caller): Promise<ReviewDetail> {
  const v = await db.taskVersion.findUniqueOrThrow({
    where: { id: r.versionId },
    include: { state: true },
  });
  const hidden = !covers(
    platformGrants(caller)['answer.view'] ?? projectGrants(caller, r.projectId)['answer.view'],
    caller,
    { projectId: r.projectId, ownerId: r.authorId },
  );
  const stored = recordSchema.parse(r.record);
  const record = hidden ? recordSchema.parse({}) : stored;
  const prior = hidden
    ? null
    : r.previousId
      ? await db.taskVersion.findUniqueOrThrow({ where: { id: r.previousId } })
      : await returnedBefore(db, v);
  return {
    ...(await summary(db, r, caller)),
    ...record,
    review: versionLabel(v.source, r.mode, v.state),
    previousId: r.previousId,
    previousNumber: prior?.number ?? null,
    changes: prior ? changes(prior, v) : [],
    aiCalls: await db.platformModelCall.count({ where: { workId: r.id, purpose: 'ai_review' } }),
    answersHidden: hidden,
    ...(hidden ? {} : { task: readContent(v) }),
    undecided: hidden || r.mode === 'ai_only' || r.state === 'advisory' ? [] : undecided(record),
    outcomes: checks.map((check) => ({ check, outcome: outcomeOf(check, r, stored) })),
  };
}
export function author(r: TaskReview, caller: Caller) {
  if (r.authorId !== caller.id && !caller.admin) throw new ForbiddenException();
}
export async function open(db: Db, r: TaskReview, caller: Caller) {
  if (r.reviewerId !== caller.id || r.authorId === caller.id) throw new ForbiddenException();
  if (r.state !== 'open') throw new ConflictException('This review is ' + r.state + '.');
  const version = await db.taskVersion.findUniqueOrThrow({ where: { id: r.versionId } });
  if ((await authors(db, version)).has(caller.id))
    throw new ForbiddenException('An editor cannot review this version.');
}
export function reset(record: ReviewRecord) {
  record.answers = [...record.carried];
  record.findings = record.findings
    .filter((f) => f.source !== 'reviewer')
    .map((f) => ({
      id: f.id,
      check: f.check,
      source: f.source,
      reason: f.reason,
      suggestion: f.suggestion,
      decision: null,
    }));
  record.declineReason = null;
}
/** All state changes hold the task lock, including the orchestrator's last step. */
export async function persist(db: Db, r: TaskReview, record: ReviewRecord) {
  return db.taskReview.update({
    where: { id: r.id },
    data: { reviewerId: r.reviewerId, state: r.state, outcome: r.outcome, record: toJson(record) },
  });
}
export async function publishState(db: Db, r: TaskReview, record: ReviewRecord, state: string) {
  let label = r.state === 'ai_failed' ? aiFailed : 'review not finished';
  const oracle = record.ai?.submittedBy;
  if (oracle && state === 'changes_requested')
    label = 'changes requested by Oracle via ' + oracle.name;
  const dismissed = record.findings.flatMap((f) =>
    f.decision === 'dismiss' && f.decisionReason
      ? [{ finding: f.reason, reason: f.decisionReason }]
      : [],
  );
  if (state === 'accepted') {
    const task = await db.task.findUniqueOrThrow({ where: { id: r.taskId } });
    await recordActivity(db, {
      accountId: r.reviewerId ?? r.authorId,
      action: 'task_accepted',
      projectId: r.projectId,
      targetId: r.versionId,
      targetKind: 'task_version',
      targetName: task.name,
      detail: oracle ? 'Oracle (' + r.mode + ')' : r.mode,
    });
    const approval = r.reviewerId ? 'approved by ' + (await person(db, r.reviewerId)) : '';
    label = oracle
      ? 'accepted by Oracle via ' + oracle.name
      : [
          r.mode !== 'human_only' ? 'checked by AI' : '',
          approval,
          dismissed.length
            ? String(dismissed.length) +
              ' issue' +
              (dismissed.length === 1 ? '' : 's') +
              ' dismissed by the author'
            : '',
        ]
          .filter(Boolean)
          .join(', ');
    const { number } = await db.taskVersion.findUniqueOrThrow({ where: { id: r.versionId } });
    const active = { version: { taskId: r.taskId }, state: { in: inUseStates } };
    if (
      await db.taskVersionState.findFirst({
        where: { ...active, version: { taskId: r.taskId, number: { gt: number } } },
      })
    )
      state = 'replaced';
    else await db.taskVersionState.updateMany({ where: active, data: { state: 'replaced' } });
  }
  await db.taskVersionState.update({
    where: { versionId: r.versionId },
    data: { state, review: { state, mode: r.mode, label, dismissed, reviewId: r.id } },
  });
}
export async function finish(db: Db, url: string, r: TaskReview, record: ReviewRecord) {
  const missing = undecided(record);
  if (r.mode !== 'ai_only' && missing.length)
    throw new ConflictException({ message: 'Decide on ' + missing.join(', '), undecided: missing });
  const change =
    record.answers.some((a) => a.decision === 'change') ||
    record.findings.some((f) => f.decision === 'change' || !f.decision);
  r.state = 'finished';
  r.outcome = change ? 'changes_requested' : 'accepted';
  await publishState(db, r, record, r.outcome);
  await notify(db, url, r, r.authorId, change ? 'Changes requested.' : 'Task version accepted.');
}
