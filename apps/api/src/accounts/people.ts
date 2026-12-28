import { findReview, notify, persist } from '../reviews/reviews.js';
import { recordSchema } from '../reviews/review.schema.js';
import { recordActivity } from '../platform/activity.js';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Emails } from '../email/emails.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import type { HandOver, OwnedAnswer, OwnedItem, Person } from './account.schema.js';
import { stateOf } from './policy.js';

export type Tx = Prisma.TransactionClient;
export const activeAdmin = { admin: true, deactivatedAt: null, emailConfirmedAt: { not: null } };

/** Serialize membership changes, especially two admins removing one another. */
export async function lockPeople(tx: Tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(4161)`;
}

export async function projectName(tx: Tx, id: string) {
  const project = isId(id)
    ? await tx.project.findUnique({ where: { id }, select: { name: true } })
    : null;
  if (!project) throw new NotFoundException('No such project.');
  return project.name;
}

export async function findPerson(tx: Tx, id: string) {
  const person = isId(id)
    ? await tx.account.findUnique({ where: { id }, include: { roles: true } })
    : null;
  if (!person) throw new NotFoundException('No such account.');
  return person;
}

export async function people(tx: Tx, projectId?: string): Promise<Person[]> {
  if (projectId) await projectName(tx, projectId);
  const accounts = await tx.account.findMany({
    where: projectId ? { OR: [{ admin: true }, { roles: { some: { projectId } } }] } : {},
    select: {
      id: true,
      email: true,
      name: true,
      admin: true,
      deactivatedAt: true,
      emailConfirmedAt: true,
      roles: { where: projectId ? { projectId } : {}, select: { projectId: true, role: true } },
    },
    orderBy: { name: 'asc' },
  });
  const count = accounts.filter((a) => a.admin && stateOf(a) === 'active').length;
  return accounts.map((account) => {
    const { id, name, email, admin, roles } = account;
    const state = stateOf(account);
    return {
      id,
      name,
      email,
      admin,
      roles,
      state,
      lastAdmin: admin && state === 'active' && count === 1,
    };
  });
}

const assignedStates = ['open', 'ai_running', 'ai_failed'];

function assignments(tx: Tx, reviewerId: string) {
  return tx.taskReview.findMany({
    where: { reviewerId, state: { in: assignedStates } },
    select: { id: true, taskId: true, projectId: true },
    orderBy: { taskId: 'asc' },
  });
}

export async function changeAccess(
  tx: Tx,
  accountId: string,
  id: string,
  change: { admin: boolean } | { deactivate: boolean },
  publicUrl: string,
) {
  await lockPeople(tx);
  const person = await findPerson(tx, id);
  if (!person.emailConfirmedAt) throw new ConflictException('Wait for email confirmation.');
  if (
    person.admin &&
    !person.deactivatedAt &&
    ('admin' in change ? !change.admin : change.deactivate) &&
    (await tx.account.count({ where: activeAdmin })) === 1
  )
    throw new ConflictException({
      code: 'last_admin',
      message: 'The last active admin must keep access.',
    });
  if ('admin' in change ? person.admin !== change.admin : change.deactivate)
    await recordActivity(tx, {
      accountId,
      action:
        'admin' in change ? (change.admin ? 'role_given' : 'role_removed') : 'account_deactivated',
      targetKind: 'account',
      targetId: id,
      targetName: person.name,
      detail: 'admin' in change ? 'Admin' : '',
    });
  if ('admin' in change) {
    await tx.account.update({ where: { id }, data: change });
  } else {
    if (change.deactivate) {
      for (const row of await assignments(tx, id)) {
        const r = await findReview(tx, { projectId: row.projectId, reviewId: row.id }, true);
        if (r.reviewerId !== id || !assignedStates.includes(r.state)) continue;
        const record = recordSchema.parse(r.record);
        r.reviewerId = null;
        if (r.state === 'open') {
          r.state = 'declined';
          record.declineReason = 'The reviewer’s account was deactivated.';
        }
        await persist(tx, r, record);
        await notify(
          tx,
          publicUrl,
          r,
          r.authorId,
          'The reviewer’s account was deactivated. Choose another reviewer.',
        );
      }
      await tx.session.deleteMany({ where: { accountId: id } });
      await tx.passwordLink.deleteMany({ where: { accountId: id } });
    }
    await tx.account.update({
      where: { id },
      data: change.deactivate
        ? {
            deactivatedAt: new Date(),
            passwordVersion: { increment: 1 },
            pendingEmail: null,
            confirmationHash: null,
            confirmationExpiresAt: null,
          }
        : { deactivatedAt: null },
    });
  }
  const text =
    'admin' in change
      ? change.admin
        ? 'You are now an admin.'
        : 'Your admin role was removed.'
      : change.deactivate
        ? 'Your account was deactivated.'
        : 'Your account was reactivated.';
  await Emails.queue(tx, { kind: 'access_change', to: person.email, text });
}

export async function owned(tx: Tx, ownerId: string): Promise<OwnedAnswer> {
  await findPerson(tx, ownerId);
  const query = {
    where: { ownerId },
    select: {
      id: true,
      name: true,
      projectId: true,
      createdBy: { select: { id: true, name: true } },
    },
  } as const;
  const items: OwnedItem[] = [];
  function add(kind: OwnedItem['kind'], rows: Omit<OwnedItem, 'kind'>[]) {
    for (const row of rows) items.push({ ...row, kind });
  }
  add(
    'config',
    await tx.config.findMany({
      ...query,
      where: { ownerId, versions: { none: { modelConfigVersionId: { not: null } } } },
    }),
  );
  add('model_config', await tx.modelConfig.findMany(query));
  add('harness_config', await tx.harnessConfig.findMany(query));
  add('task', await tx.task.findMany(query));
  add('experiment', await tx.experiment.findMany(query));
  add('profile', await tx.behaviourProfile.findMany(query));
  const reviews = await assignments(tx, ownerId);
  const tasks = await tx.task.findMany({
    where: { id: { in: reviews.map((r) => r.taskId) } },
    select: { id: true, name: true },
  });
  const names = new Map(tasks.map((t) => [t.id, t.name]));
  return {
    items,
    openReviews: reviews.map(({ id, projectId, taskId }) => ({
      id,
      projectId,
      name: names.get(taskId) ?? 'Task review',
    })),
  };
}

export async function handOver(
  tx: Tx,
  accountId: string,
  ownerId: string,
  { toAccountId, items }: HandOver,
) {
  await lockPeople(tx);
  const receiver = await findPerson(tx, toAccountId);
  await recordActivity(tx, {
    accountId,
    action: 'items_transferred',
    targetKind: 'account',
    targetId: receiver.id,
    targetName: receiver.name,
    detail: String(items.length),
  });
  const held = await owned(tx, ownerId);
  for (const { kind, id } of items) {
    const item = held.items.find((row) => row.kind === kind && row.id === id);
    if (!item) throw new ConflictException('This account does not own that item.');
    if (
      stateOf(receiver) !== 'active' ||
      (!receiver.admin && !receiver.roles.some((r) => r.projectId === item.projectId))
    )
      throw new ConflictException('Choose a person with access to this project.');
    const update = { where: { id, ownerId }, data: { ownerId: toAccountId } };
    switch (kind) {
      case 'config':
        await tx.config.update(update);
        break;
      case 'model_config':
        await tx.modelConfig.update(update);
        break;
      case 'harness_config':
        await tx.harnessConfig.update(update);
        break;
      case 'task':
        await tx.task.update(update);
        break;
      case 'experiment':
        await tx.experiment.update(update);
        break;
      case 'profile':
        await tx.behaviourProfile.update(update);
        break;
    }
  }
}
