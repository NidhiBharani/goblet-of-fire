import { Body, Controller, Get, Inject, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { Emails } from '../email/emails.js';
import type { Deployment } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { recordActivity } from '../platform/activity.js';
import { granting } from '../platform/roles.js';
import { explainSaveError } from '../projects/names.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { typedText } from '../typed-text.js';
import { deployedProfile, resolveDeployment } from './deployments.js';
import { configPairSchema, type ConfigPair } from '../configs/config.schema.js';
import { materializeConfig } from '../configs/resolve-config.js';
import { showHarness, ChatConfigs, eligible, fail, missing, type Tx } from './config.js';

const confirmed = z.literal(true);
const createSchema = configPairSchema.extend({
  name: typedText.pipe(z.string().min(1).max(150)),
  channel: z.enum(['chat', 'api']),
  enabled: z.boolean(),
  confirmed,
});
const changeSchema = z.union([
  configPairSchema.extend({ confirmed }),
  z.strictObject({ restoreChangeId: z.int32().positive(), confirmed }),
  z.strictObject({ enabled: z.boolean(), confirmed }),
]);
const limitsSchema = z.strictObject({
  callsPerMinute: z.int32().positive(),
  dailySpendUsd: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER),
  confirmed,
});
type Address = { projectId: string; deploymentId: string };

// The archive guard takes the same lock. A restore must see the latest availability.
async function lock(tx: Tx, projectId: string) {
  await tx.$executeRaw`SELECT 1 FROM "Project" WHERE id=${projectId}::uuid FOR UPDATE`;
}
async function existing(tx: Tx, { projectId, deploymentId }: Address) {
  if (!isId(deploymentId)) missing();
  await lock(tx, projectId);
  return (await tx.deployment.findUnique({ where: { id: deploymentId, projectId } })) ?? missing();
}

async function record(
  tx: Tx,
  caller: Caller,
  publicUrl: string,
  d: Deployment,
  action: 'created' | 'switched' | 'restored' | 'enabled' | 'disabled' | 'limits',
  restoredFromId: number | null = null,
) {
  const { projectId, name, channel, configVersionId, enabled, callsPerMinute, dailySpendUsd } = d;
  await tx.deploymentChange.create({
    data: {
      deploymentId: d.id,
      changedById: caller.id,
      configVersionId,
      action,
      enabled,
      callsPerMinute,
      dailySpendUsd,
      restoredFromId,
    },
  });
  const live = enabled && action !== 'limits';
  const label = (channel === 'api' ? 'API' : 'Chat') + ' · ' + name;
  await recordActivity(tx, {
    projectId,
    accountId: caller.id,
    action: live ? 'config_made_live' : 'setting_changed',
    targetKind: 'deployment',
    targetId: d.id,
    targetName: label,
    detail: action,
  });
  const version = configVersionId
    ? await tx.configVersion.findUniqueOrThrow({
        where: { id: configVersionId, config: { projectId } },
        include: { config: true },
      })
    : null;
  if (live && version) {
    const people = await tx.account.findMany({
      where: {
        deactivatedAt: null,
        emailConfirmedAt: { not: null },
        roles: {
          some: {
            projectId,
            role: { in: ['engineer', 'decision_maker', ...(await granting(tx, 'config.live'))] },
          },
        },
      },
      select: { email: true },
    });
    const link = new URL('/projects/' + projectId + '/' + channel + '-deployments', publicUrl);
    link.searchParams.set('deployment', d.id);
    for (const { email } of people)
      await Emails.queue(tx, {
        kind: 'live_config_change',
        projectId,
        to: email,
        text:
          label +
          ' now uses ' +
          version.config.name +
          (version.modelConfigVersionId ? '' : ' version ' + String(version.number)) +
          '. Changed by ' +
          caller.name +
          '.\n' +
          link.href,
      });
  }
  const result = { ...d, dailySpendUsd: dailySpendUsd.toNumber() };
  if (!version?.modelConfigVersionId) return result;
  const { modelConfigVersionId, harnessConfigVersionId, contentHash } = version;
  const evaluated = (await evaluatedSettings(tx, projectId, [contentHash])).has(contentHash);
  return {
    ...result,
    modelConfigVersionId,
    harnessConfigVersionId,
    contentHash,
    evaluated,
    warnings: evaluated ? [] : ['Not evaluated'],
  };
}

// Evidence belongs to the exact settings used in a scored experiment trial.
// A saved source version is insufficient if the experiment overrode it.
async function evaluatedSettings(tx: Tx, projectId: string, hashes: string[]) {
  if (!hashes.length) return new Set<string>();
  const rows = await tx.configVersion.findMany({
    where: {
      contentHash: { in: hashes },
      config: { projectId },
      modelConfigVersionId: { not: null },
      trials: {
        some: {
          projectId,
          runId: { not: null },
          scores: {
            some: {
              ending: {
                notIn: [
                  'not_scored_container_fault',
                  'not_scored_judge_fault',
                  'not_scored_provider_fault',
                  'not_scored_settings_mismatch',
                ],
              },
            },
          },
        },
      },
    },
    select: { contentHash: true },
    distinct: ['contentHash'],
  });
  return new Set(rows.map((r) => r.contentHash));
}

async function savePair(tx: Tx, projectId: string, actor: string, input: ConfigPair) {
  const resolved = await eligible(tx, projectId, input, 409);
  return (await materializeConfig(tx, projectId, actor, resolved)).id;
}

@Controller('projects/:projectId/deployments')
export class DeploymentsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(ChatConfigs) private readonly configs: ChatConfigs,
  ) {}

  @Get()
  @Needs('deployment.view', projectInAddress)
  async deployments(@Param('projectId') projectId: string) {
    const deployments = await this.db.deployment.findMany({
      where: { projectId },
      orderBy: [{ name: 'asc' }, { channel: 'asc' }],
      include: {
        legacyProfiles: true,
        changes: {
          orderBy: { id: 'desc' },
          include: {
            changedBy: { select: { name: true } },
            configVersion: {
              select: {
                number: true,
                settings: true,
                modelConfigVersionId: true,
                harnessConfigVersionId: true,
                contentHash: true,
                modelConfigVersion: { select: { config: { select: { archivedAt: true } } } },
                harnessConfigVersion: { select: { config: { select: { archivedAt: true } } } },
                config: { select: { name: true, projectId: true, archivedAt: true } },
              },
            },
          },
        },
        sharedAllowance: true,
      },
    });
    const hashes = deployments.flatMap((d) =>
      d.changes.flatMap((c) => (c.configVersion ? [c.configVersion.contentHash] : [])),
    );
    const evaluated = await evaluatedSettings(this.db, projectId, hashes);
    return deployments.map(
      ({ dailySpendUsd, sharedAllowance, changes, legacyProfiles, ...deployment }) => {
        const history = changes.map(({ changedBy, configVersion: v, dailySpendUsd, ...change }) => {
          const version = v?.config.projectId === projectId ? v : null;
          return {
            ...change,
            changedBy: changedBy.name,
            dailySpendUsd: dailySpendUsd?.toNumber() ?? null,
            ...deployedProfile(version, change.configVersionId, legacyProfiles),
            version: version
              ? {
                  name: version.config.name,
                  number: version.number,
                  modelConfigVersionId: version.modelConfigVersionId,
                  harnessConfigVersionId: version.harnessConfigVersionId,
                  contentHash: version.contentHash,
                  evaluated: evaluated.has(version.contentHash),
                  archived: !!(
                    version.config.archivedAt ||
                    version.modelConfigVersion?.config.archivedAt ||
                    version.harnessConfigVersion?.config.archivedAt
                  ),
                }
              : null,
          };
        });
        const current = history.find((c) => c.configVersionId === deployment.configVersionId);
        return {
          ...deployment,
          modelConfigVersionId: current?.version?.modelConfigVersionId ?? null,
          harnessConfigVersionId: current?.version?.harnessConfigVersionId ?? null,
          contentHash: current?.version?.contentHash ?? null,
          evaluated: current?.version?.evaluated ?? false,
          profileVersionId: current?.profileVersionId ?? null,
          changes: history,
          dailySpendUsd: dailySpendUsd.toNumber(),
          sharedAllowance: sharedAllowance && {
            dailySpendUsd: sharedAllowance.dailySpendUsd.toNumber(),
          },
        };
      },
    );
  }

  @Post('preview')
  @Needs('config.live', projectInAddress)
  async preview(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: configPairSchema }) input: ConfigPair,
  ) {
    const { name, contentHash, warnings, settings, model, harness, harnessSettings } =
      await eligible(this.db, projectId, input, 409);
    const evaluated = (await evaluatedSettings(this.db, projectId, [contentHash])).has(contentHash);
    return {
      ...input,
      name,
      contentHash,
      evaluated,
      settings,
      model,
      harness,
      ...(showHarness(caller, projectId) && { harnessSettings }),
      warnings: evaluated ? warnings : [...warnings, 'Not evaluated'],
    };
  }
  @Post()
  @Needs('config.live', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: createSchema }) input: z.infer<typeof createSchema>,
  ) {
    const { name, channel, enabled } = input;
    return this.db
      .$transaction(async (tx) => {
        await lock(tx, projectId);
        const configVersionId = await savePair(tx, projectId, caller.id, input);
        const d = await tx.deployment.create({
          data: { projectId, name, channel, configVersionId, enabled },
        });
        return record(tx, caller, this.settings.publicUrl, d, 'created');
      })
      .catch(explainSaveError);
  }

  @Put(':deploymentId')
  @Needs('config.live', projectInAddress)
  async change(
    @Param() address: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: changeSchema }) input: z.infer<typeof changeSchema>,
  ) {
    return this.db.$transaction(async (tx) => {
      const d = await existing(tx, address);
      const restoredFromId = 'restoreChangeId' in input ? input.restoreChangeId : null;
      let configVersionId = d.configVersionId;
      if (restoredFromId) {
        configVersionId =
          (
            await tx.deploymentChange.findUnique({
              where: { id: restoredFromId, deploymentId: d.id },
            })
          )?.configVersionId ?? missing();
      } else if ('modelConfigVersionId' in input) {
        configVersionId = await savePair(tx, d.projectId, caller.id, input);
      }
      const enabled = 'enabled' in input ? input.enabled : d.enabled;
      if (restoredFromId || ('enabled' in input && input.enabled)) {
        if (!configVersionId)
          fail(409, 'no_config', 'Select saved model and harness versions first.');
        await resolveDeployment(tx, this.configs, { ...d, configVersionId });
      }
      const updated = await tx.deployment.update({
        where: { id: d.id },
        data: { configVersionId, enabled },
      });
      const action = restoredFromId
        ? 'restored'
        : 'enabled' in input
          ? enabled
            ? 'enabled'
            : 'disabled'
          : 'switched';
      return record(tx, caller, this.settings.publicUrl, updated, action, restoredFromId);
    });
  }

  @Put(':deploymentId/limits')
  @Needs('api.manage', projectInAddress)
  async limits(
    @Param() address: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: limitsSchema }) { callsPerMinute, dailySpendUsd }: z.infer<typeof limitsSchema>,
  ) {
    return this.db.$transaction(async (tx) => {
      const { id } = await existing(tx, address);
      const updated = await tx.deployment.update({
        where: { id },
        data: { callsPerMinute, dailySpendUsd },
      });
      return record(tx, caller, this.settings.publicUrl, updated, 'limits');
    });
  }
}
