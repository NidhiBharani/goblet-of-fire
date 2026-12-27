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
