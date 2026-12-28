import { projectGrants, type Caller } from '../access/caller.js';
import { BadRequestException, HttpException, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { available } from '../adapters/builds.js';
import { inspectConfig } from '../capabilities/check-config.js';
import {
  type ResolvedConfig,
  type ConfigSelection,
  type ConfigOverrides,
  configOverridesSchema,
  modelSettingsSchema,
  configSettingsSchema,
  profilesSchema,
  harnessSettingsSchema,
} from '../configs/config.schema.js';
import { resolveConfig } from '../configs/resolve-config.js';
import { lockProfiles } from '../configs/lock-profiles.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import { reasonOverLimit } from '../experiment-limits/over-limit.js';
import type { Prisma } from '../generated/prisma/client.js';

export type Tx = Prisma.TransactionClient;
export const setupSchema = z.strictObject({
  harnessBuildId: z.guid(),
  modelEntryId: z.guid(),
  settings: configSettingsSchema,
});
// Old publications used the agent fallback even before settings stored a profile choice.
export const deploymentSetup = setupSchema.extend({
  settings: configSettingsSchema.extend({
    profiles: profilesSchema.default({ mode: 'each_agents_own', versions: [] }),
  }),
});
export type Setup = z.infer<typeof setupSchema>;
export const snapshot = setupSchema.extend({
  harnessSettings: harnessSettingsSchema.optional(),
  overrides: configOverridesSchema.optional(),
  modelConfigVersionId: z.guid().optional(),
  harnessConfigVersionId: z.guid().optional(),
  contentHash: z.string().optional(),
  name: z.string(),
  version: z.number().nullable(),
  slug: z.string().nullable(),
  harness: z.string(),
  model: z.string(),
  memory: z.string(),
  profileVersionId: z.string().nullable(),
  image: z.string(),
  familyId: z.string(),
  pairId: z.string().nullable(),
});
export function fail(status: number, code: string, message: string, extra: object = {}): never {
  throw new HttpException({ code, message, ...extra }, status);
}
export function missing(): never {
  return fail(404, 'not_found', 'No such item.');
}
export function buildReason(status: Parameters<typeof available>[0]) {
  return available(status)
    ? null
    : status?.installed
      ? 'The harness did not pass its adapter kit.'
      : 'This build is not installed.';
}
@Injectable()
export class ChatConfigs {
  constructor(@Inject(ExperimentLimitsStore) private readonly limits: ExperimentLimitsStore) {}
  private async inspect(tx: Tx, input: Setup) {
    const build = await tx.harnessBuild.findUnique({
      where: { id: input.harnessBuildId },
      include: { status: true },
    });
    const locked = buildReason(build?.status ?? null);
    if (!build || locked) return { reason: locked ?? 'This build is not installed.' };
    try {
      const { reasons, modelName, versions } = await inspectConfig(tx, input);
      const reason =
        reasons[0]?.reason ??
        reasonOverLimit(await this.limits.read(tx), 'tokensPerTrial', input.settings.tokenBudget);
      if (reason) return { reason };
      return { reason: null, build, modelName, versions };
    } catch (error) {
      if (error instanceof BadRequestException) return { reason: error.message };
      throw error;
    }
  }
  // Only the current deployment and its own immutable change log can supply this ID.
  async resolve(
    tx: Tx,
    projectId: string,
    id: string,
    frozen: { profileVersionId: string | null } | null,
  ) {
    const saved =
      (await tx.configVersion.findFirst({
        where: { id, config: { projectId, archivedAt: null } },
        include: { config: true },
      })) ?? missing();
    const { modelConfigVersionId, harnessConfigVersionId } = saved;
    if (modelConfigVersionId && harnessConfigVersionId) {
      const resolved = await eligible(
        tx,
        projectId,
        { modelConfigVersionId, harnessConfigVersionId },
        409,
      );
      if (resolved.contentHash !== saved.contentHash)
        fail(409, 'config_cannot_run', 'The saved settings have changed. Select new versions.');
      return conversationConfig(resolved, id);
    }
    const input = deploymentSetup.parse({
      harnessBuildId: saved.harnessBuildId,
      modelEntryId: saved.modelEntryId,
      settings: saved.settings,
    });
    if (input.settings.profiles.mode === 'each_agents_own') {
      if (!frozen)
        fail(
          409,
          'profile_choice_required',
          'Save a version with one profile or No profile before deploying.',
        );
      input.settings.profiles = frozen.profileVersionId
        ? { mode: 'named', profileVersionId: frozen.profileVersionId }
        : { mode: 'none' };
    }
    // Pin the same model and pair versions that passed validation.
    const checked = await this.inspect(tx, input);
    if (checked.reason !== null) fail(409, 'config_cannot_run', checked.reason);
    const {
      build,
      modelName,
      versions: { modelEntryVersionId, pairEntryId },
    } = checked;
    const { settings } = input;
    const profiles = await lockProfiles(tx, projectId, settings.profiles, build, frozen);
    const profileVersionId = profiles.mode === 'named' ? profiles.profileVersionId : null;
    return {
      configVersionId: id,
      config: {
        ...input,
        name: saved.config.name,
        slug: saved.config.slug,
        version: saved.number,
        harness: build.name + ' ' + build.version,
        model: modelName,
        memory: settings.memoryMode,
        profileVersionId,
        image: build.image,
        familyId: modelEntryVersionId,
        pairId: pairEntryId,
      },
    };
  }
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
  if (!modelConfigVersionId || !harnessConfigVersionId) return null;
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
      version: null,
      slug: null,
      harness: harness.name + ' ' + harness.version,
      memory: settings.memoryMode,
      profileVersionId: null,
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
