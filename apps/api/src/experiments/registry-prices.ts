import type { Prisma } from '../generated/prisma/client.js';
import type { Plan } from './plan.js';

/** Current prices serve unpinned calls such as the judge. A pin gets only its own price. */
export async function registryPrices(
  db: Prisma.TransactionClient,
  saved: Plan['prices'] = {},
  pins: string[] = [],
): Promise<Plan['prices']> {
  const rates = { inputPricePerMillion: true, outputPricePerMillion: true } as const;
  const models = await db.modelEntry.findMany({
    where: { state: 'approved' },
    select: {
      id: true,
      currentVersion: { select: rates },
      versions: { where: { id: { in: pins } }, select: { id: true, ...rates } },
    },
  });
  const prices: Plan['prices'] = {};
  for (const { id, currentVersion, versions } of models) {
    for (const v of [...versions, { id, ...currentVersion }])
      if (v.inputPricePerMillion && v.outputPricePerMillion)
        prices[v.id] = {
          catalog: true,
          inputUsdPerMillion: v.inputPricePerMillion.toNumber(),
          outputUsdPerMillion: v.outputPricePerMillion.toNumber(),
        };
  }
  return { ...prices, ...saved };
}
