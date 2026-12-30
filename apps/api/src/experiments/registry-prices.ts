import type { Prisma } from '../generated/prisma/client.js';
import type { Plan } from './plan.js';

/** A version keeps its own rates. A model owner can explicitly cover unpriced
 * pins of the same real model when a new experiment is planned. */
export async function registryPrices(
  db: Prisma.TransactionClient,
  saved: Plan['prices'] = {},
  pins: string[] = [],
): Promise<Plan['prices']> {
  const rates = {
    inputPricePerMillion: true,
    cachedInputPricePerMillion: true,
    outputPricePerMillion: true,
    realModel: true,
  } as const;
  const models = await db.modelEntry.findMany({
    where: { state: 'approved' },
    select: {
      id: true,
      currentVersion: { select: { ...rates, priceUnpricedPins: true } },
      versions: { where: { id: { in: pins } }, select: { id: true, ...rates } },
    },
  });
  const prices: Plan['prices'] = {};
  for (const { id, currentVersion, versions } of models) {
    if (!currentVersion) continue;
    for (const v of [...versions, { id, ...currentVersion }]) {
      const rate =
        v.inputPricePerMillion === null &&
        v.outputPricePerMillion === null &&
        currentVersion.priceUnpricedPins &&
        v.realModel &&
        v.realModel === currentVersion.realModel
          ? currentVersion
          : v;
      if (rate.inputPricePerMillion && rate.outputPricePerMillion)
        prices[v.id] = {
          catalog: true,
          inputUsdPerMillion: rate.inputPricePerMillion.toNumber(),
          ...(rate.cachedInputPricePerMillion && {
            cachedInputUsdPerMillion: rate.cachedInputPricePerMillion.toNumber(),
          }),
          outputUsdPerMillion: rate.outputPricePerMillion.toNumber(),
        };
    }
  }
  for (const [id, price] of Object.entries(saved)) if (!price.catalog) prices[id] = price;
  return prices;
}
