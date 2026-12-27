import { BadRequestException } from '@nestjs/common';
import type { ConfigChange } from '../configs/config.schema.js';
import type { Database } from '../database/database.js';
import { reasonOverLimit } from '../experiment-limits/experiment-limits.js';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
import type { Plan } from './plan.js';

/** Throws the reason the changes to a plan's configs cannot be saved. The plan is checked before. */
export async function checkConfigChanges(
  database: Database,
  { baselineId, compared }: Plan,
  changes: ConfigChange[],
  limits: LimitsInForce,
): Promise<void> {
  const planned = new Set([baselineId, ...compared.map(({ configVersionId }) => configVersionId)]);
  const changed = new Set<string>();
  for (const { configVersionId, harnessBuildId, modelEntryId, settings } of changes) {
    if (!planned.has(configVersionId)) {
      throw new BadRequestException(
        'There is a change to a config version that the plan does not name.',
      );
    }
    const { config, number } = await database.configVersion.findUniqueOrThrow({
      where: { id: configVersionId },
      include: { config: true },
    });
    if (changed.has(configVersionId)) {
      throw new BadRequestException(
        `There are two changes to ${config.name}, version ${String(number)}.`,
      );
    }
    changed.add(configVersionId);

    const change = `The change to ${config.name}`;
    if (!(await database.harnessBuild.findUnique({ where: { id: harnessBuildId } }))) {
      throw new BadRequestException(`${change} names a harness build that is not installed.`);
    }
    if (!(await database.modelEntry.findUnique({ where: { id: modelEntryId } }))) {
      throw new BadRequestException(`${change} names a model entry that does not exist.`);
    }
    const overLimit = reasonOverLimit(limits, 'tokensPerTrial', settings.tokenBudget);
    if (overLimit) throw new BadRequestException(`${change} is over a limit. ${overLimit}`);
  }
}
