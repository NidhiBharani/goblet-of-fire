import { BadGatewayException } from '@nestjs/common';
import type { Family } from '../capabilities/capabilities.schema.js';
import type { Database } from '../database/database.js';
import type { Settings } from '../settings.js';
import { discover, type Reported } from './proxy-link.js';
import { addVersion, families, initialContent } from './versions.js';

export function fromReport(entries: Family[], report: Reported, date: Date) {
  const {
    name,
    realModel,
    contextWindow,
    maxOutputTokens,
    inputPricePerMillion,
    outputPricePerMillion,
  } = report;
  const actual = initialContent(entries, realModel?.split('/').at(-1) ?? name);
  const content = actual.family ? actual : initialContent(entries, name);
  return {
    ...content,
    realModel,
    contextWindow: contextWindow ?? content.contextWindow,
    maxOutputTokens: maxOutputTokens ?? content.maxOutputTokens,
    inputPricePerMillion,
    outputPricePerMillion,
    priceDate:
      inputPricePerMillion !== null || outputPricePerMillion !== null
        ? date.toISOString().slice(0, 10)
        : null,
  };
}

export async function syncModels(database: Database, settings: Settings) {
  const { models, result } = await discover(database, settings);
  if (result === 'wrong_address' || result === 'key_refused')
    throw new BadGatewayException('Could not read the proxy link. The previous list is unchanged.');
  return database.$transaction(
    async (tx) => {
      await tx.$executeRaw`LOCK TABLE "ModelEntry" IN SHARE ROW EXCLUSIVE MODE`;
      const entries = await families(tx);
      const lastSyncedAt = new Date();
      const names = new Set(models.map((m) => m.name));
      await tx.modelEntry.updateMany({
        where: { name: { notIn: [...names] } },
        data: { state: 'retired' },
      });
      for (const report of models) {
        const { name } = report;
        const existing = await tx.modelEntry.findUnique({ where: { name } });
        const content = fromReport(entries, report, lastSyncedAt);
        const retired = content.capabilities.retired?.some(
          (r) => r.match === name || r.match === report.realModel?.split('/').at(-1),
        );
        const state = retired
          ? 'retired'
          : !existing || existing.state === 'retired'
            ? 'discovered'
            : existing.state;
        const data = { reported: report, lastSeenAt: lastSyncedAt };
        const model = await tx.modelEntry.upsert({
          where: { name },
          create: { name, state, ...data },
          update: { state, ...data },
        });
        if (!model.currentVersionId)
          await addVersion(tx, model, content, 'Discovered on the proxy link');
      }
      await tx.modelSync.upsert({
        where: { id: 1 },
        create: { lastSyncedAt },
        update: { lastSyncedAt },
      });
    },
    { timeout: 30000 },
  );
}
