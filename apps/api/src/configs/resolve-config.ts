import { inspectConfig, refuseInvalid } from '../capabilities/check-config.js';
import { contentHash } from '../content-hash.js';
import type { Prisma } from '../generated/prisma/client.js';
import { selectedVersions } from './components.js';
import {
  configSettingsSchema,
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
  const harnessSettings = harnessSettingsSchema
    .strip()
    .parse({ ...harness.settings, ...overrides });
  // Inactive resources must not turn one execution into several paid runs.
  if (harnessSettings.skills === 'off') harnessSettings.skillVersionIds = [];
  if (!['on_from_seed', 'shared'].includes(harnessSettings.memoryMode))
    harnessSettings.seedMemoryVersionId = null;
  const settings = configSettingsSchema.strip().parse({ ...modelSettings, ...harnessSettings });
  const checked = await inspectConfig(tx, { harnessBuildId, modelEntryId, settings });
  refuseInvalid(checked.reasons);
  return {
    modelConfigVersionId,
    harnessConfigVersionId,
    modelEntryId,
    modelEntryVersionId,
    harnessBuildId,
    name: model.name + ' v' + model.number + ' / ' + harness.name + ' v' + harness.number,
    model: model.model,
    harness: harness.harness,
    image,
    settings,
    modelSettings,
    harnessSettings,
    contentHash: contentHash({
      modelEntryVersionId,
      harnessBuildId,
      modelSettings,
      harnessSettings,
    }),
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
        connect: { id: modelConfigVersionId, config: { projectId, archivedAt: null } },
      },
      harnessConfigVersion: {
        connect: { id: harnessConfigVersionId, config: { projectId, archivedAt: null } },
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
