import type { Prisma } from '../generated/prisma/client.js';
import type { HarnessBuildSummary, ModelEntrySummary } from './config.schema.js';

/** Every installed build, by name and then oldest first. */
export async function readHarnessBuilds(
  database: Prisma.TransactionClient,
): Promise<HarnessBuildSummary[]> {
  return database.harnessBuild.findMany({
    select: { id: true, name: true, version: true },
    orderBy: [{ name: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
}

/** Every model entry, by name. */
export async function readModelEntries(
  database: Prisma.TransactionClient,
): Promise<ModelEntrySummary[]> {
  return database.modelEntry.findMany({
    select: { id: true, name: true },
    orderBy: [{ name: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
}
