import { Emails, resultsAffected } from '../email/emails.js';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { familySchema, type Family } from '../capabilities/capabilities.schema.js';
import { checkedEntry, reference } from '../capabilities/entries.js';
import { contentHash } from '../content-hash.js';
import { toJson } from '../database/to-json.js';
import type { Prisma, ModelEntry } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { modelContentSchema, type ModelContent, type ModelVersion } from './models.schema.js';
import type { Tx } from '../database/database.js';

export const withSaver = { savedBy: { select: { name: true } } } as const;
export const withVersion = { currentVersion: { include: withSaver } } as const;
type Version = Prisma.ModelEntryVersionGetPayload<{ include: typeof withSaver }>;

export function describeVersion(row: Version): ModelVersion {
  const {
    id,
    modelEntryId,
    number,
    createdAt,
    note,
    savedBy,
    savedById,
    contentHash,
    startedFromId,
    ...fields
  } = row;
  return {
    id,
    modelEntryId,
    number,
    note,
    savedBy,
    savedById,
    contentHash,
    startedFromId,
    createdAt: createdAt.toISOString(),
    content: modelContentSchema.parse({
      ...fields,
      inputPricePerMillion: row.inputPricePerMillion?.toNumber() ?? null,
      cachedInputPricePerMillion: row.cachedInputPricePerMillion?.toNumber() ?? null,
      outputPricePerMillion: row.outputPricePerMillion?.toNumber() ?? null,
      priceDate: row.priceDate?.toISOString().slice(0, 10) ?? null,
    }),
  };
}

export function checkedContent(
  content: Omit<ModelContent, 'capabilities'> & { capabilities: unknown },
): ModelContent {
  const capabilities = checkedEntry(content.capabilities);
  if (capabilities.kind !== 'model_family')
    throw new BadRequestException('capabilities.kind must be model_family.');
  if (
    !content.priceDate &&
    (content.inputPricePerMillion !== null ||
      content.outputPricePerMillion !== null ||
      content.cachedInputPricePerMillion != null)
  )
    throw new BadRequestException('Give a priceDate for these prices.');
  if (content.cachedInputPricePerMillion != null && content.inputPricePerMillion === null)
    throw new BadRequestException('Give an input price alongside the cached input price.');
  return { ...content, capabilities };
}

export async function lockedModel(tx: Tx, id: string, base?: string) {
  if (!isId(id)) throw new NotFoundException();
  await tx.$executeRaw`SELECT 1 FROM "ModelEntry" WHERE id=${id}::uuid FOR UPDATE`;
  const model = await tx.modelEntry.findUnique({ where: { id }, include: withVersion });
  if (!model?.currentVersion) throw new NotFoundException('No such model entry.');
  if (base && model.currentVersionId !== base)
    throw new ConflictException('Reload the newest model entry version before saving.');
  return { ...model, currentVersion: model.currentVersion };
}

/** Call under the lock on the stable name, or for an entry made in this transaction. */
export async function addVersion(
  tx: Tx,
  model: ModelEntry,
  content: ModelContent,
  note: string,
  savedById: string | null = null,
  startedFromId = model.currentVersionId,
) {
  const last = await tx.modelEntryVersion.findFirst({
    where: { modelEntryId: model.id },
    orderBy: { number: 'desc' },
  });
  const row = await tx.modelEntryVersion.create({
    include: withSaver,
    data: {
      ...content,
      priceUnpricedPins: content.priceUnpricedPins ?? false,
      cachedInputPricePerMillion: content.cachedInputPricePerMillion ?? null,
      capabilities: toJson(content.capabilities),
      priceDate: content.priceDate ? new Date(content.priceDate) : null,
      modelEntryId: model.id,
      number: (last?.number ?? 0) + 1,
      startedFromId,
      note,
      savedById,
      contentHash: contentHash(content),
    },
  });
  await tx.modelEntry.update({ where: { id: model.id }, data: { currentVersionId: row.id } });
  // A rate-only edit cannot change a locked experiment's results.
  if (
    last &&
    (last.family !== row.family ||
      last.realModel !== row.realModel ||
      last.contextWindow !== row.contextWindow ||
      last.maxOutputTokens !== row.maxOutputTokens ||
      contentHash({ capabilities: last.capabilities }) !==
        contentHash({ capabilities: row.capabilities }))
  )
    await resultsAffected(
      tx,
      {
        runs: {
          some: {
            OR: [
              { configVersion: { modelEntryId: model.id } },
              { trials: { some: { scores: { some: { judgeModelEntryId: model.id } } } } },
            ],
          },
        },
      },
      'A model used in this experiment has a new version.',
    );
  return describeVersion(row);
}

export async function families(tx: Tx) {
  const rows = await tx.capabilityEntry.findMany({
    where: { kind: 'model_family' },
    distinct: ['name'],
    orderBy: { number: 'desc' },
  });
  return rows.map(({ entry }) => familySchema.parse(entry));
}
export function blank(name: string) {
  const template = familySchema.parse(reference('new-model-template.json'));
  return familySchema.parse({
    ...template,
    name:
      name
        .toLowerCase()
        .replace(/[^a-z0-9.-]/g, '-')
        .replace(/^[.-]+/, '') || 'model',
    match: [name],
    label: name,
  });
}

export function matchFamily(entries: Family[], name: string) {
  const matches = (pattern: string) =>
    pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : pattern === name;
  const family = entries.find(
    (f) => f.match.some(matches) || f.retired?.some((r) => matches(r.match)),
  );
  if (!family) return null;
  const overrides = family.models?.find((m) => m.match.some(matches));
  return familySchema.parse({
    ...family,
    settings: { ...family.settings, ...overrides?.settings },
    models: [],
  });
}

export function initialContent(entries: Family[], name: string): ModelContent {
  const family = matchFamily(entries, name);
  const capabilities = family ?? blank(name);
  return {
    family: family?.name ?? null,
    realModel: null,
    contextWindow: capabilities.settings.context_window?.max ?? null,
    maxOutputTokens: capabilities.settings.max_output_tokens?.max ?? null,
    inputPricePerMillion: null,
    outputPricePerMillion: null,
    priceDate: null,
    capabilities,
    origin: family ? 'prebuilt' : 'template',
  };
}

export async function prepareModels(tx: Tx) {
  const entries = await families(tx);
  for (const model of await tx.modelEntry.findMany({ where: { currentVersionId: null } })) {
    await addVersion(tx, model, initialContent(entries, model.name), 'Matched by setup');
  }
}

/** LiteLLM may omit the provider prefix in a reply. Keep distinct qualified names distinct. */
export function sameRealModel(previous: string | null, observed: string) {
  if (previous === null) return false;
  return (
    previous === observed ||
    previous.slice(previous.indexOf('/') + 1) === observed ||
    observed.slice(observed.indexOf('/') + 1) === previous
  );
}

/** A call or a sync can be first to see a change. Recheck the name under its row lock. */
export async function observeRealModel(
  tx: Tx,
  id: string,
  realModel: string,
  report?: ModelContent,
) {
  const model = await lockedModel(tx, id);
  const previous = describeVersion(model.currentVersion).content;
  if (sameRealModel(previous.realModel, realModel)) return;
  const changed = previous.realModel !== null;
  const content = changed
    ? (report ?? {
        ...previous,
        realModel,
        priceDate: null,
        cachedInputPricePerMillion: null,
        priceUnpricedPins: false,
        inputPricePerMillion: null,
        outputPricePerMillion: null,
      })
    : { ...previous, realModel };
  const note = changed
    ? 'The proxy link changed from ' + String(previous.realModel) + ' to ' + realModel + '.'
    : 'The proxy link reported ' + realModel + '.';
  await addVersion(tx, model, content, note);
  if (changed)
    await Emails.admins(tx, {
      kind: 'model_change',
      text: model.name + ' now points to a different model.',
    });
  if (changed) await tx.modelEntry.update({ where: { id }, data: { warning: note } });
}

/** Materialise family edits as new versions so a queued trial can still use the original map.
 * Per-model overrides (including a lower reported limit) survive a change to the family. */
export async function applyFamily(
  tx: Tx,
  family: Family,
  previous: Family | undefined,
  note: string,
  savedById: string,
) {
  const rows = await tx.modelEntry.findMany({
    where: { currentVersion: { family: family.name } },
    orderBy: { id: 'asc' },
  });
  for (const { id } of rows) {
    const model = await lockedModel(tx, id);
    const content = describeVersion(model.currentVersion).content;
    if (content.family !== family.name) continue;
    const match = (entry: Family) =>
      matchFamily([entry], content.realModel?.split('/').at(-1) ?? model.name) ??
      matchFamily([entry], model.name) ??
      entry;
    const before = previous ? match(previous) : undefined;
    const capabilities = match(family);
    for (const [name, setting] of Object.entries(content.capabilities.settings)) {
      const prior = before?.settings[name];
      if (prior && contentHash(setting) !== contentHash(prior))
        capabilities.settings[name] = setting;
    }
    if (content.maxOutputTokens === before?.settings.max_output_tokens?.max)
      content.maxOutputTokens = capabilities.settings.max_output_tokens?.max ?? null;
    if (content.contextWindow === before?.settings.context_window?.max)
      content.contextWindow = capabilities.settings.context_window?.max ?? null;
    await addVersion(tx, model, { ...content, capabilities }, note, savedById);
  }
}
