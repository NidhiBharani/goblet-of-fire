import { settingNames } from '../configs/config.schema.js';
import { refusals, type Refusal } from './allowed-options.js';
import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { withOutputLimit } from './capabilities.schema.js';
import { allowedOptions } from './allowed-options.js';
import { adapterSchema, familySchema, pairSchema } from './capabilities.schema.js';

export interface Selection {
  harnessBuildId: string;
  modelEntryId: string;
  modelEntryVersionId?: string | null | undefined;
}
export async function adapterEntry(
  database: Prisma.TransactionClient,
  build: { name: string; version: string },
) {
  return database.capabilityEntry.findFirst({
    where: { kind: 'adapter', name: build.name, harnessVersions: { has: build.version } },
    orderBy: { number: 'desc' },
  });
}

export async function configOptions(
  database: Prisma.TransactionClient,
  { harnessBuildId, modelEntryId, modelEntryVersionId }: Selection,
) {
  const [build, model] = await Promise.all([
    database.harnessBuild.findUnique({ where: { id: harnessBuildId } }),
    database.modelEntry.findUnique({
      where: { id: modelEntryId },
      include: { currentVersion: true },
    }),
  ]);
  if (!build || !model?.currentVersion)
    throw new BadRequestException('Choose an installed build and a registered model.');
  const [chosen, pairs] = await Promise.all([
    adapterEntry(database, build),
    database.capabilityEntry.findMany({
      where: { kind: 'pair' },
      distinct: ['name'],
      orderBy: [{ createdAt: 'desc' }, { number: 'desc' }],
    }),
  ]);
  if (!chosen)
    throw new BadRequestException('No adapter entry. Choose a harness with a capability entry.');
  const adapter = adapterSchema.parse(chosen.entry);
  // Eligibility is live. The family and limits come from the exact catalog version selected.
  const version =
    modelEntryVersionId && modelEntryVersionId !== model.currentVersionId
      ? await database.modelEntryVersion.findUnique({
          where: { id: modelEntryVersionId, modelEntryId },
        })
      : model.currentVersion;
  if (!version)
    throw new BadRequestException(
      'This model entry version is unavailable. Save a new model config version with an approved entry.',
    );
  const family = withOutputLimit(familySchema.parse(version.capabilities), version.maxOutputTokens);
  const overrides = pairs
    .map((row) => ({ id: row.id, entry: pairSchema.parse(row.entry) }))
    .filter(({ entry }) => entry.adapter === adapter.name);
  const pair =
    overrides.find((p) => p.entry.model === model.name) ??
    overrides.find((p) => p.entry.model === version.family);
  const options = allowedOptions({
    adapter,
    model: family,
    pair: pair?.entry ?? null,
    responses: model.name === 'gpt-6-luna',
  });
  for (const [setting, limit] of [
    ['maxOutputTokens', version.maxOutputTokens],
    ['contextWindow', version.contextWindow],
  ] as const) {
    const option = options[setting];
    if (option && limit !== null) option.max = Math.min(option.max ?? limit, limit);
  }
  return {
    options,
    model,
    adapterEntryId: chosen.id,
    modelEntryVersionId: version.id,
    pairEntryId: pair?.id ?? null,
  };
}

interface Config extends Selection {
  settings: Record<string, unknown>;
}

export async function inspectConfig(database: Prisma.TransactionClient, config: Config) {
  const reasons: Refusal[] = [];
  const selected = await configOptions(database, config);
  const { model, options, adapterEntryId, modelEntryVersionId, pairEntryId } = selected;
  if (model.state !== 'approved')
    reasons.push({
      setting: 'modelEntryId',
      reason: model.name + ' is ' + model.state + '.',
      instead: 'Choose an approved model.',
    });
  if (!options.toolCalls?.allowed)
    reasons.push({
      setting: 'toolCalls',
      reason: model.name + ' — ' + (options.toolCalls?.reason ?? 'Tool calls are unknown.'),
      instead: 'Choose a model that can call tools on Chat Completions.',
    });
  reasons.push(...refusals(options, config.settings));
  return {
    reasons,
    modelName: model.name,
    versions: { adapterEntryId, modelEntryVersionId, pairEntryId },
  };
}

export async function checkConfig(database: Prisma.TransactionClient, config: Config) {
  return (await inspectConfig(database, config)).reasons;
}

export function explainRefusal(r: Refusal) {
  const name =
    r.setting === 'modelEntryId'
      ? 'Model'
      : r.setting === 'toolCalls'
        ? 'Tool calls'
        : (Object.entries(settingNames).find(([key]) => key === r.setting)?.[1] ?? r.setting);
  return name + ' — ' + r.reason + ' ' + r.instead;
}
export function refuseInvalid(reasons: Refusal[]) {
  if (reasons.length)
    throw new BadRequestException({
      statusCode: 400,
      message: reasons.map(explainRefusal).join(' '),
      refusals: reasons,
    });
}
