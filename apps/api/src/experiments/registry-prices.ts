import type { Prisma } from '../generated/prisma/client.js';
import type { Plan } from './plan.js';

/** Fill only absent prices. A dated price already chosen in the plan wins. */
export async function registryPrices(
  db: Prisma.TransactionClient,
  saved: Plan['prices'] = {},
): Promise<Plan['prices']> {
  const models = await db.modelEntry.findMany({
    where: { state: 'approved' },
    select: {
      id: true,
      currentVersion: { select: { inputPricePerMillion: true, outputPricePerMillion: true } },
    },
  });
  const prices: Plan['prices'] = {};
  for (const { id, currentVersion: v } of models) {
    if (v?.inputPricePerMillion && v.outputPricePerMillion)
      prices[id] = {
        inputUsdPerMillion: v.inputPricePerMillion.toNumber(),
        outputUsdPerMillion: v.outputPricePerMillion.toNumber(),
      };
  }
  return { ...prices, ...saved };
}
