import { BadRequestException } from '@nestjs/common';
import { requireBuild } from '../adapters/builds.js';
import { lockedModel } from '../models/versions.js';
import { checkHarness, checkResources } from './component-support.js';
import { inspectConfig, refuseInvalid } from '../capabilities/check-config.js';
import { contentHash } from '../content-hash.js';
import type { Prisma, ConfigVersion } from '../generated/prisma/client.js';
import { selectedVersions } from './components.js';
import {
  configSettingsSchema,
  effectiveHarnessSettings,
  harnessSettingsSchema,
  modelSettingsSchema,
  type ConfigSelection,
  type ResolvedConfig,
} from './config.schema.js';

/** Resolve without writing. A preview never adds a library entry or an execution snapshot. */
export async function resolveConfig(
  tx: Prisma.TransactionClient,
  projectId: string,
  selection: ConfigSelection,
): Promise<ResolvedConfig> {
  const { modelConfigVersionId, harnessConfigVersionId, overrides } = selection;
  const { model, harness, image } = await selectedVersions(
    tx,
    projectId,
    modelConfigVersionId,
    harnessConfigVersionId,
  );
  const { modelEntryVersionId, modelEntryId } = model;
  const { harnessBuildId } = harness;
  const modelSettings = modelSettingsSchema.strip().parse({ ...model.settings, ...overrides });
  const requested = harnessSettingsSchema.strip().parse({ ...harness.settings, ...overrides });
  await checkHarness(tx, projectId, harnessBuildId, requested);
  const harnessSettings = effectiveHarnessSettings(requested, harness.normalization);
  const settings = configSettingsSchema.strip().parse({ ...modelSettings, ...harnessSettings });
  const checked = await inspectConfig(tx, {
    harnessBuildId,
    modelEntryId,
    modelEntryVersionId,
    settings,
  });
  refuseInvalid(checked.reasons);
  return {
    modelConfigVersionId,
    harnessConfigVersionId,
    modelEntryId,
    modelEntryVersionId,
    harnessBuildId,
    name:
      model.name +
      ' v' +
      String(model.number) +
      ' / ' +
      harness.name +
      ' v' +
      String(harness.number),
    model: model.model,
    harness: harness.harness,
    image,
    settings,
    modelSettings,
    harnessSettings,
    contentHash: contentHash({
      modelEntryVersionId,
      harnessBuildId,
      // Explicit inheritance and an older config with no timeout are the same execution.
      modelSettings: {
        ...modelSettings,
        timeoutSeconds: modelSettings.timeoutSeconds ?? undefined,
      },
      harnessSettings,
    }),
    ...(model.warning && { modelWarning: model.warning }),
    warnings: [model.warning, harness.warning].filter((v): v is string => v !== null),
    versions: checked.versions,
  };
}

/** A private execution identity for a run or deployment. Never reuse one from another plan. */
export function materializeConfig(
  tx: Prisma.TransactionClient,
  projectId: string,
  actorId: string,
  resolved: ResolvedConfig,
) {
  const {
    name,
    modelConfigVersionId,
    harnessConfigVersionId,
    modelEntryVersionId,
    harnessBuildId,
    modelEntryId,
    settings,
    harnessSettings,
    contentHash,
  } = resolved;
  return tx.configVersion.create({
    data: {
      config: { create: { projectId, ownerId: actorId, createdById: actorId, name } },
      number: 1,
      note: 'Selected for execution',
      savedBy: { connect: { id: actorId } },
      modelConfigVersion: {
        connect: {
          id: modelConfigVersionId,
          config: { projectId, archivedAt: null, disabled: false },
        },
      },
      harnessConfigVersion: {
        connect: {
          id: harnessConfigVersionId,
          config: { projectId, archivedAt: null, disabled: false },
        },
      },
      modelEntryVersion: { connect: { id: modelEntryVersionId, modelEntryId } },
      modelEntry: { connect: { id: modelEntryId } },
      harnessBuild: { connect: { id: harnessBuildId } },
      settings,
      harnessSettings,
      contentHash,
    },
    include: { config: true },
  });
}

/** Lock and validate the original choices, preserving private overrides even on a repeat. */
export async function resolveSnapshot(
  tx: Prisma.TransactionClient,
  projectId: string,
  config: ConfigVersion,
) {
  const { modelConfigVersionId, harnessConfigVersionId } = config;
  if (!modelConfigVersionId || !harnessConfigVersionId)
    throw new BadRequestException('Select a model config version and a harness config version.');
  const resolved = await resolveConfig(tx, projectId, {
    modelConfigVersionId,
    harnessConfigVersionId,
    overrides: {
      ...modelSettingsSchema.strip().parse(config.settings),
      ...harnessSettingsSchema.parse(config.harnessSettings),
    },
  });
  if (resolved.contentHash !== config.contentHash)
    throw new BadRequestException(
      'The selected versions no longer reproduce the saved settings. Choose new versions.',
    );
  return resolved;
}

export function unavailableRun(reason: string) {
  return (
    reason + ' Restore the pinned version to resume or choose another version in a new experiment.'
  );
}

/** Recheck mutable availability at admission. A locked trial keeps its original limits,
 * adapter settings and model entry version even if new versions have appeared since lock. */
export async function unavailableForTrial(
  tx: Prisma.TransactionClient,
  projectId: string,
  config: ConfigVersion,
) {
  const { modelConfigVersionId, harnessConfigVersionId, harnessBuildId } = config;
  try {
    if (modelConfigVersionId && harnessConfigVersionId) {
      const { model, modelState } = await selectedVersions(
        tx,
        projectId,
        modelConfigVersionId,
        harnessConfigVersionId,
      );
      if (modelState !== 'approved') return model.model + ' is ' + modelState + '.';
      await checkResources(tx, projectId, harnessSettingsSchema.parse(config.harnessSettings));
    } else {
      const model = await lockedModel(tx, config.modelEntryId);
      if (model.state !== 'approved') return model.name + ' is ' + model.state + '.';
    }
    await requireBuild(tx, harnessBuildId);
    return null;
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    return error.message;
  }
}

export async function trialVersions(database: Prisma.TransactionClient, configVersionId: string) {
  const config = await database.configVersion.findUniqueOrThrow({
    where: { id: configVersionId },
    include: { config: { select: { projectId: true } } },
  });
  if (config.modelConfigVersionId)
    return (await resolveSnapshot(database, config.config.projectId, config)).versions;
  await requireBuild(database, config.harnessBuildId);
  const checked = await inspectConfig(database, {
    ...config,
    settings: configSettingsSchema.parse(config.settings),
  });
  refuseInvalid(checked.reasons);
  return checked.versions;
}
