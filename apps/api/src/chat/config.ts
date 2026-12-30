import { projectGrants, type Caller } from '../access/caller.js';
import { BadRequestException, HttpException } from '@nestjs/common';
import { z } from 'zod';
import {
  type ResolvedConfig,
  type ConfigSelection,
  type ConfigOverrides,
  configOverridesSchema,
  modelSettingsSchema,
  configSettingsSchema,
  harnessSettingsSchema,
} from '../configs/config.schema.js';
import { resolveConfig } from '../configs/resolve-config.js';
import type { Tx } from '../database/database.js';

export const snapshot = z.strictObject({
  harnessBuildId: z.guid(),
  modelEntryId: z.guid(),
  settings: configSettingsSchema,
  harnessSettings: harnessSettingsSchema,
  overrides: configOverridesSchema.optional(),
  modelConfigVersionId: z.guid(),
  harnessConfigVersionId: z.guid(),
  contentHash: z.string(),
  name: z.string(),
  harness: z.string(),
  model: z.string(),
  memory: z.string(),
  image: z.string(),
  familyId: z.string(),
  pairId: z.string().nullable(),
});
export function fail(status: number, code: string, message: string, extra: object = {}): never {
  throw new HttpException({ code, message, ...extra }, status);
}
export function invalidKey(): never {
  return fail(401, 'invalid_key', 'Supply an active key for this API deployment.');
}
export function missing(): never {
  return fail(404, 'not_found', 'No such item.');
}
/** The config of a deployment, when its versions still give the settings that were saved. */
export async function resolveDeployed(tx: Tx, projectId: string, configVersionId: string) {
  const { modelConfigVersionId, harnessConfigVersionId, contentHash } =
    (await tx.configVersion.findFirst({
      where: { id: configVersionId, config: { projectId } },
    })) ?? missing();
  const resolved = await eligible(
    tx,
    projectId,
    { modelConfigVersionId, harnessConfigVersionId },
    409,
  );
  if (resolved.contentHash !== contentHash)
    fail(409, 'config_cannot_run', 'The saved settings have changed. Select new versions.');
  return conversationConfig(resolved, configVersionId);
}
export async function eligible(
  tx: Tx,
  projectId: string,
  input: ConfigSelection,
  status: 409 | 422,
) {
  try {
    return await resolveConfig(tx, projectId, input);
  } catch (error) {
    if (error instanceof BadRequestException) fail(status, 'config_cannot_run', error.message);
    throw error;
  }
}

export async function conversationProblem(tx: Tx, projectId: string, value: unknown) {
  const config = snapshot.parse(value);
  const { modelConfigVersionId, harnessConfigVersionId, harnessSettings } = config;
  try {
    const resolved = await resolveConfig(tx, projectId, {
      modelConfigVersionId,
      harnessConfigVersionId,
      overrides: { ...modelSettingsSchema.strip().parse(config.settings), ...harnessSettings },
    });
    return config.contentHash === resolved.contentHash
      ? null
      : 'The saved settings have changed. Choose new versions and replay.';
  } catch (error) {
    if (error instanceof BadRequestException) return error.message;
    throw error;
  }
}

export async function checkConversation(tx: Tx, projectId: string, value: unknown) {
  const reason = await conversationProblem(tx, projectId, value);
  if (reason) fail(409, 'config_cannot_run', reason);
}

export function conversationConfig(
  resolved: ResolvedConfig,
  configVersionId: string | null = null,
  overrides?: ConfigOverrides,
) {
  const {
    modelConfigVersionId,
    harnessConfigVersionId,
    contentHash,
    harnessBuildId,
    modelEntryId,
    settings,
    harnessSettings,
    name,
    model,
    harness,
    image,
    versions,
  } = resolved;
  return {
    configVersionId,
    config: {
      ...(overrides && { overrides }),
      modelConfigVersionId,
      harnessConfigVersionId,
      contentHash,
      harnessBuildId,
      modelEntryId,
      settings,
      harnessSettings,
      name,
      model,
      image,
      harness: harness.name + ' ' + harness.version,
      memory: settings.memoryMode,
      familyId: versions.modelEntryVersionId,
      pairId: versions.pairEntryId,
    },
  };
}

export function showHarness(caller: Caller, projectId: string) {
  return caller.admin || projectGrants(caller, projectId)['config.view'] === 'yes';
}

const publicConfig = snapshot.omit({ image: true, pairId: true }).strip();
export function visible(value: unknown, showHarness = false) {
  const { familyId, harnessSettings, ...config } = publicConfig.parse(value);
  return { ...config, modelEntryVersionId: familyId, ...(showHarness && { harnessSettings }) };
}
