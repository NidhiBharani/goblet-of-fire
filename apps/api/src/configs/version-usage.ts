import { NotFoundException } from '@nestjs/common';
import { projectGrants, type Caller } from '../access/caller.js';
import type { Prisma } from '../generated/prisma/client.js';
import { library } from './library.js';
import { isId } from '../is-id.js';
import type { LibraryUsage } from '../projects/project.schema.js';

type Tx = Prisma.TransactionClient;

export function resourcePin(kind: 'skills' | 'seed-memories', id: string) {
  return kind === 'skills'
    ? { path: ['skillVersionIds'], array_contains: [id] }
    : { path: ['seedMemoryVersionId'], equals: id };
}

/** Only expose navigable evidence. Neither private chats nor internal snapshot
 * identifiers belong in a project library. Match resources after overrides. */
export async function versionUsage(
  db: Tx,
  caller: Caller,
  projectId: string,
  kind: string,
  id: string,
): Promise<LibraryUsage> {
  if (!isId(id) || !(await library(db, projectId, kind).count([id]))) throw new NotFoundException();
  const answer: LibraryUsage = { harnesses: [], deployments: [], experiments: [], trials: 0 };
  if (kind === 'skills' || kind === 'seed-memories') {
    const pins = await db.harnessConfigVersion.findMany({
      where: { config: { projectId }, settings: resourcePin(kind, id) },
      select: {
        configId: true,
        id: true,
        number: true,
        config: { select: { name: true, archivedAt: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    answer.harnesses = pins.map(({ configId, id: versionId, number, config }) => ({
      configId,
      versionId,
      number,
      name: config.name,
      archived: !!config.archivedAt,
    }));
  }

  const config =
    kind === 'model-configs' ? { modelConfigVersionId: id } : { harnessConfigVersionId: id };
  const configVersion =
    kind === 'skills' || kind === 'seed-memories'
      ? { harnessSettings: resourcePin(kind, id) }
      : config;
  const grants = projectGrants(caller, projectId);
  if (caller.admin || grants['deployment.view'] === 'yes') {
    const history = await db.deployment.findMany({
      where: { projectId, changes: { some: { configVersion } } },
      select: {
        id: true,
        name: true,
        enabled: true,
        channel: true,
        configVersionId: true,
        changes: { where: { configVersion }, select: { configVersionId: true } },
      },
      orderBy: { name: 'asc' },
    });
    answer.deployments = history.map(({ changes, configVersionId, ...item }) => ({
      ...item,
      current: changes.some((c) => c.configVersionId === configVersionId),
    }));
  }
  if (caller.admin || grants['experiment.view'] === 'yes') {
    const resolved =
      kind === 'skills'
        ? { harnessSettings: { skillVersionIds: [id] } }
        : kind === 'seed-memories'
          ? { harnessSettings: { seedMemoryVersionId: id } }
          : config;
    // A draft has selected cells but no runs. A locked experiment may have
    // selected equivalent cells which share one run under a different pin.
    answer.experiments = await db.experiment.findMany({
      where: {
        projectId,
        OR: [
          { runs: { some: { configVersion } } },
          { plan: { path: ['matrix', 'cells'], array_contains: [{ selected: true, resolved }] } },
        ],
        ...(caller.admin
          ? {}
          : { AND: { OR: [{ state: { not: 'draft' } }, { ownerId: caller.id }] } }),
      },
      select: { id: true, name: true, state: true },
      orderBy: { createdAt: 'desc' },
    });
    answer.trials = await db.trial.count({ where: { projectId, configVersion } });
  }
  return answer;
}
