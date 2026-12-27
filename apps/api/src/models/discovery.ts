import { Emails } from '../email/emails.js';
import { BadGatewayException } from '@nestjs/common';
import type { Family } from '../capabilities/capabilities.schema.js';
import type { Database } from '../database/database.js';
import type { Settings } from '../settings.js';
import { discover, type Reported } from './proxy-link.js';
import { observeRealModel, addVersion, families, initialContent } from './versions.js';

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
      const missing = await tx.modelEntry.updateManyAndReturn({
        where: { state: { not: 'retired' }, name: { notIn: [...names] } },
        data: { state: 'retired' },
      });
      for (const m of missing)
        await Emails.admins(tx, { kind: 'model_change', text: m.name + ' was retired.' });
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
        if (retired && existing && existing.state !== 'retired')
          await Emails.admins(tx, { kind: 'model_change', text: name + ' was retired.' });
        if (!model.currentVersionId)
          await addVersion(tx, model, content, 'Discovered on the proxy link');
        else if (report.realModel) await observeRealModel(tx, model.id, report.realModel, content);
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

export function templateFor(report: Reported, date: Date) {
  const template = fromReport([], report, date);
  const { settings } = template.capabilities;
  const source = 'https://docs.litellm.ai/docs/proxy/model_info';
  if (report.toolCalls !== null)
    settings.tool_calls = report.toolCalls
      ? { support: 'yes', type: 'boolean', source }
      : { support: 'no', reason: 'The proxy reports no tool calls.', source };
  if (report.contextWindow)
    settings.context_window = {
      support: 'yes',
      type: 'integer',
      max: report.contextWindow,
      source,
    };
  if (report.maxOutputTokens)
    settings.max_output_tokens = {
      support: 'yes',
      type: 'integer',
      min: 1,
      max: report.maxOutputTokens,
      source,
    };
  return template;
}
