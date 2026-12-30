import type { Prisma } from '../generated/prisma/client.js';
import type { ActivityPage } from './platform.schema.js';

type Entry = Pick<
  ActivityPage['entries'][number],
  'accountId' | 'action' | 'targetId' | 'targetKind' | 'targetName'
> & { projectId?: string | null; detail?: string };

// Callers supply labels and IDs only. Never serialize a request, settings or credentials.
export async function recordActivity(tx: Prisma.TransactionClient, entry: Entry) {
  const person = await tx.account.findUniqueOrThrow({
    where: { id: entry.accountId },
    select: { name: true },
  });
  await tx.activityEntry.create({ data: { ...entry, personName: person.name } });
}

/** Records a change of a project's settings, or of the platform's when no project is given. */
export function recordSettingChange(
  tx: Prisma.TransactionClient,
  accountId: string,
  targetName: string,
  projectId?: string,
) {
  return recordActivity(tx, {
    accountId,
    action: 'setting_changed',
    targetName,
    ...(projectId === undefined
      ? { targetKind: 'settings', targetId: null }
      : { targetKind: 'project', targetId: projectId, projectId }),
  });
}
