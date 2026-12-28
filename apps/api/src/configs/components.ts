import { checkHarness, checkModel } from './component-support.js';
import { inProject, newest } from '../profiles/versions.js';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { sameRealModel } from '../models/versions.js';
import { available } from '../adapters/builds.js';
import { contentHash } from '../content-hash.js';
import type { ModelEntry, Prisma } from '../generated/prisma/client.js';
import {
  harnessSettingsSchema,
  modelSettingsSchema,
  type HarnessConfigVersion,
  type ModelConfigVersion,
  type NewHarnessConfig,
  type NewModelConfig,
  type HarnessConfigChange,
  type ModelConfigChange,
} from './config.schema.js';

type Tx = Prisma.TransactionClient;

const author = { select: { name: true } } as const;
const withModel = {
  savedBy: author,
  config: true,
  modelEntryVersion: { include: { modelEntry: { include: { currentVersion: true } } } },
} as const;
const withBuild = {
  savedBy: author,
  config: true,
  harnessBuild: { include: { status: true } },
} as const;
type ModelRow = Prisma.ModelConfigVersionGetPayload<{ include: typeof withModel }>;
type HarnessRow = Prisma.HarnessConfigVersionGetPayload<{ include: typeof withBuild }>;

function describe(row: ModelRow | HarnessRow) {
  const { id, configId, config, number, note, savedById, startedFromId, contentHash, createdAt } =
    row;
  return {
    configId,
    versionId: id,
    name: config.name,
    ownerId: config.ownerId,
    archivedAt: config.archivedAt?.toISOString() ?? null,
    number,
    note,
    savedById,
    savedByName: row.savedBy.name,
    startedFromId,
    contentHash,
    createdAt: createdAt.toISOString(),
  };
}

export function modelAvailabilityWarning(model: Pick<ModelEntry, 'name' | 'state'>) {
  return model.state === 'approved'
    ? null
    : model.name + ' is ' + model.state + '. Save a new version with an approved model.';
}

function describeModel(row: ModelRow): ModelConfigVersion {
  const { modelEntryVersion: version } = row;
  const model = version.modelEntry;
  const current = model.currentVersion?.realModel;
  const drift =
    current && version.realModel && !sameRealModel(version.realModel, current)
      ? 'The proxy link changed from ' +
        version.realModel +
        ' to ' +
        current +
        '. The pinned settings may produce different results.'
      : model.warning;
  return {
    ...describe(row),
    modelEntryId: model.id,
    modelEntryVersionId: version.id,
    model: model.name,
    modelEntryNumber: version.number,
    realModel: version.realModel,
    warning: modelAvailabilityWarning(model) ?? drift,
    settings: modelSettingsSchema.parse(row.settings),
  };
}

function describeHarness(row: HarnessRow): HarnessConfigVersion {
  const {
    harnessBuild: { name, version, status },
  } = row;
  const settings = harnessSettingsSchema.parse(row.settings);
  return {
    ...describe(row),
    harnessBuildId: row.harnessBuildId,
    harness: { name, version },
    settings,
    warning: !available(status)
      ? 'This build is unavailable. Save a new version with an installed build.'
      : settings.memoryMode === 'shared'
        ? 'Shared memory carries over between trials. There will be no verdict.'
        : null,
  };
}

function versionFields(
  content: object,
  actorId: string,
  reason: string,
  previous?: { id: string; number: number },
  baseVersionId?: string,
  basedOnVersionId?: string,
) {
  if (baseVersionId && previous?.id !== baseVersionId)
    throw new ConflictException('Reload the latest version before saving.');
  return {
    number: (previous?.number ?? 0) + 1,
    note: reason,
    savedById: actorId,
    startedFromId: basedOnVersionId ?? previous?.id ?? null,
    contentHash: contentHash(content),
  };
}

export async function createModelConfig(
  tx: Tx,
  projectId: string,
  actorId: string,
  input: NewModelConfig | (ModelConfigChange & { configId: string; basedOnVersionId?: string }),
) {
  const { modelEntryVersionId, reason } = input;
  const settings = modelSettingsSchema.parse({
    temperature: null,
    thinkingEffort: null,
    maxOutputTokens: null,
    ...input.settings,
  });
  await checkModel(tx, modelEntryVersionId, settings);
  const content = { modelEntryVersionId, settings };
  let configId: string;
  let previous;
  if ('configId' in input) {
    configId = input.configId;
    const where = inProject(projectId, configId);
    await tx.$executeRaw`SELECT 1 FROM "ModelConfig" WHERE id=${configId}::uuid AND "projectId"=${projectId}::uuid FOR UPDATE`;
    const existing = await tx.modelConfig.findUnique({
      where: { ...where, archivedAt: null },
      include: { versions: newest },
    });
    if (!existing) throw new NotFoundException();
    previous = existing.versions[0];
  } else {
    configId = (
      await tx.modelConfig.create({
        data: { name: input.name, projectId, ownerId: actorId, createdById: actorId },
      })
    ).id;
  }
  return describeModel(
    await tx.modelConfigVersion.create({
      data: {
        configId,
        ...content,
        ...versionFields(
          content,
          actorId,
          reason,
          previous,
          'baseVersionId' in input ? input.baseVersionId : undefined,
          'basedOnVersionId' in input ? input.basedOnVersionId : undefined,
        ),
      },
      include: withModel,
    }),
  );
}

export async function createHarnessConfig(
  tx: Tx,
  projectId: string,
  actorId: string,
  input: NewHarnessConfig | (HarnessConfigChange & { configId: string; basedOnVersionId?: string }),
) {
  const { harnessBuildId, reason } = input;
  const settings = harnessSettingsSchema.parse({
    stepBudget: 30,
    tokenBudget: 200000,
    memoryMode: 'off',
    skills: 'own_and_profile',
    tools: null,
    instructions: '',
    skillVersionIds: [],
    seedMemoryVersionId: null,
    ...input.settings,
  });
  await checkHarness(tx, projectId, harnessBuildId, settings);
  const content = { harnessBuildId, settings };
  let configId: string;
  let previous;
  if ('configId' in input) {
    configId = input.configId;
    const where = inProject(projectId, configId);
    await tx.$executeRaw`SELECT 1 FROM "HarnessConfig" WHERE id=${configId}::uuid AND "projectId"=${projectId}::uuid FOR UPDATE`;
    const existing = await tx.harnessConfig.findUnique({
      where: { ...where, archivedAt: null },
      include: { versions: newest },
    });
    if (!existing) throw new NotFoundException();
    previous = existing.versions[0];
  } else {
    configId = (
      await tx.harnessConfig.create({
        data: { name: input.name, projectId, ownerId: actorId, createdById: actorId },
      })
    ).id;
  }
  return describeHarness(
    await tx.harnessConfigVersion.create({
      data: {
        configId,
        ...content,
        ...versionFields(
          content,
          actorId,
          reason,
          previous,
          'baseVersionId' in input ? input.baseVersionId : undefined,
          'basedOnVersionId' in input ? input.basedOnVersionId : undefined,
        ),
      },
      include: withBuild,
    }),
  );
}

export async function selectedVersions(
  tx: Tx,
  projectId: string,
  modelId: string,
  harnessId: string,
) {
  // A concurrent archive or model disable must wait for lock or deployment to finish.
  await tx.$executeRaw`
    SELECT 1 FROM "ModelConfigVersion" mv JOIN "ModelConfig" m ON m.id=mv."configId"
    JOIN "ModelEntryVersion" ev ON ev.id=mv."modelEntryVersionId"
    JOIN "ModelEntry" e ON e.id=ev."modelEntryId"
    JOIN "HarnessConfig" h ON h."projectId"=m."projectId"
    JOIN "HarnessConfigVersion" hv ON hv."configId"=h.id
    WHERE mv.id=${modelId}::uuid AND hv.id=${harnessId}::uuid AND m."projectId"=${projectId}::uuid
    FOR SHARE OF m,h,e`;
  const config = { projectId, archivedAt: null };
  const [model, harness] = await Promise.all([
    tx.modelConfigVersion.findUnique({ where: { id: modelId, config }, include: withModel }),
    tx.harnessConfigVersion.findUnique({ where: { id: harnessId, config }, include: withBuild }),
  ]);
  if (!model)
    throw new BadRequestException('Choose an available model config version in this project.');
  if (!harness)
    throw new BadRequestException('Choose an available harness config version in this project.');
  return {
    model: describeModel(model),
    modelState: model.modelEntryVersion.modelEntry.state,
    harness: describeHarness(harness),
    image: harness.harnessBuild.image,
  };
}

export async function readModelConfigs(
  tx: Tx,
  projectId: string,
  query: { configId?: string; versionId?: string; latest?: boolean } = {},
) {
  const { configId, versionId, latest } = query;
  const config = configId
    ? inProject(projectId, configId)
    : { projectId, ...(versionId ? {} : { archivedAt: null }) };
  const rows = await tx.modelConfigVersion.findMany({
    where: { config, ...(versionId ? { id: inProject(projectId, versionId).id } : {}) },
    include: withModel,
    orderBy: [{ config: { createdAt: 'asc' } }, { configId: 'asc' }, { number: 'desc' }],
    ...(latest ? { distinct: ['configId'] } : {}),
  });
  return rows.map(describeModel);
}

export async function readHarnessConfigs(
  tx: Tx,
  projectId: string,
  query: { configId?: string; versionId?: string; latest?: boolean } = {},
) {
  const { configId, versionId, latest } = query;
  const config = configId
    ? inProject(projectId, configId)
    : { projectId, ...(versionId ? {} : { archivedAt: null }) };
  const rows = await tx.harnessConfigVersion.findMany({
    where: { config, ...(versionId ? { id: inProject(projectId, versionId).id } : {}) },
    include: withBuild,
    orderBy: [{ config: { createdAt: 'asc' } }, { configId: 'asc' }, { number: 'desc' }],
    ...(latest ? { distinct: ['configId'] } : {}),
  });
  return rows.map(describeHarness);
}
