import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { emailKinds, type EmailKind } from './email.schema.js';

interface Message {
  kind: EmailKind;
  to: string;
  text: string;
  expiresAt?: Date;
  senderId?: string;
  projectId?: string;
  intro?: string;
}

/** Call in the transaction that makes the change. Only the delivery worker talks to SMTP. */
export const Emails = {
  async queue(
    tx: Prisma.TransactionClient,
    { kind, to, text, expiresAt, senderId, projectId, intro = emailKinds[kind].intro }: Message,
  ) {
    if (await optedOut(tx, to, kind)) {
      if (kind === 'shared_page')
        throw new UnprocessableEntityException('This person has switched off shared pages.');
      return { id: null };
    }
    return tx.email.create({
      data: {
        kind,
        to,
        text: [intro, text].filter(Boolean).join('\n\n'),
        expiresAt: expiresAt ?? null,
        senderId: senderId ?? null,
        projectId: projectId ?? null,
      },
      select: { id: true },
    });
  },
  async admins(tx: Prisma.TransactionClient, message: Omit<Message, 'to'>) {
    const admins = await tx.account.findMany({
      where: { admin: true, deactivatedAt: null, emailConfirmedAt: { not: null } },
      select: { email: true },
    });
    for (const { email } of admins) await Emails.queue(tx, { ...message, to: email });
  },
};

export async function optedOut(tx: Prisma.TransactionClient, to: string, kind: EmailKind) {
  if (emailKinds[kind].required) return false;
  const account = await tx.account.findUnique({ where: { email: to }, select: { id: true } });
  return (
    account !== null &&
    !!(await tx.emailOptOut.findUnique({
      where: { accountId_kind: { accountId: account.id, kind } },
    }))
  );
}

export async function resultsAffected(
  tx: Prisma.TransactionClient,
  where: Prisma.ExperimentWhereInput,
  change: string,
) {
  const experiments = await tx.experiment.findMany({
    where: { ...where, lockedAt: { not: null }, project: { demo: false } },
    select: {
      projectId: true,
      name: true,
      owner: { select: { email: true, deactivatedAt: true } },
    },
  });
  for (const { projectId, name, owner } of experiments) {
    if (!owner.deactivatedAt)
      await Emails.queue(tx, {
        projectId,
        kind: 'results_affected',
        to: owner.email,
        text: name + ' — ' + change,
      });
  }
}
