import { available } from '../adapters/builds.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { HarnessBuildSummary, ModelEntrySummary } from './config.schema.js';

/** Every build that a config can use now, by name and then the oldest release first. */
export async function readHarnessBuilds(
  database: Prisma.TransactionClient,
): Promise<HarnessBuildSummary[]> {
  const builds = await database.harnessBuild.findMany({
    select: { id: true, name: true, version: true, status: true },
    orderBy: [{ name: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  // Setup registers every release at once, so when a build was registered says nothing of its age.
  return builds
    .sort((one, other) =>
      one.name === other.name
        ? one.version.localeCompare(other.version, 'en', { numeric: true })
        : 0,
    )
    .filter(({ status }) => available(status))
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) || a.version.localeCompare(b.version, 'en', { numeric: true }),
    )
    .map(({ id, name, version }) => ({ id, name, version }));
}

/** Every model entry, by name. */
export async function readModelEntries(
  database: Prisma.TransactionClient,
): Promise<ModelEntrySummary[]> {
  return database.modelEntry.findMany({
    select: { id: true, name: true, state: true },
    orderBy: [{ name: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
}
