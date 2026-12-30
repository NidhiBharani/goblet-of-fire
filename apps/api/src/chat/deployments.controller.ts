import { evaluatedSettings } from '../trials/effective-result.js';
import { Body, Controller, Get, Inject, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database, type Tx } from '../database/database.js';
import { Emails } from '../email/emails.js';
import type { Deployment } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { recordActivity } from '../platform/activity.js';
import { granting } from '../platform/roles.js';
import { explainSaveError } from '../projects/names.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { typedText } from '../typed-text.js';
import { configPairSchema, type ConfigPair } from '../configs/config.schema.js';
import { materializeConfig } from '../configs/resolve-config.js';
import { showHarness, eligible, missing, resolveDeployed } from './config.js';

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
  return (
    (await tx.deployment.findUnique({
      where: { id: deploymentId, projectId, archivedAt: null },
    })) ?? missing()
  );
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
  const version = await tx.configVersion.findUniqueOrThrow({
    where: { id: configVersionId, config: { projectId } },
    include: { config: true },
  });
  if (live) {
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
          '. Changed by ' +
          caller.name +
          '.\n' +
          link.href,
      });
  }
  const { modelConfigVersionId, harnessConfigVersionId, contentHash } = version;
  const evaluated = (await evaluatedSettings(tx, projectId, [contentHash])).has(contentHash);
  return {
    ...d,
    dailySpendUsd: dailySpendUsd.toNumber(),
    modelConfigVersionId,
    harnessConfigVersionId,
    contentHash,
    evaluated,
    warnings: evaluated ? [] : ['Not evaluated'],
  };
}

const pins = {
  modelConfigVersionId: true,
  harnessConfigVersionId: true,
  contentHash: true,
} as const;

async function savePair(tx: Tx, projectId: string, actor: string, input: ConfigPair) {
  const resolved = await eligible(tx, projectId, input, 409);
  return (await materializeConfig(tx, projectId, actor, resolved)).id;
}

@Controller('projects/:projectId/deployments')
export class DeploymentsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  @Get()
  @Needs('deployment.view', projectInAddress)
  async deployments(@Param('projectId') projectId: string) {
    const deployments = await this.db.deployment.findMany({
      where: { projectId, archivedAt: null },
      orderBy: [{ name: 'asc' }, { channel: 'asc' }],
      include: {
        configVersion: { select: pins },
        changes: {
          orderBy: { id: 'desc' },
          include: {
            changedBy: { select: { name: true } },
            configVersion: {
              select: {
                ...pins,
                modelConfigVersion: { select: { config: { select: { archivedAt: true } } } },
                harnessConfigVersion: { select: { config: { select: { archivedAt: true } } } },
                config: { select: { name: true } },
              },
            },
          },
        },
      },
    });
    const hashes = deployments.flatMap((d) => d.changes.map((c) => c.configVersion.contentHash));
    const evaluated = await evaluatedSettings(this.db, projectId, hashes);
    return deployments.map(({ dailySpendUsd, changes, configVersion, ...deployment }) => {
      const history = changes.map(({ changedBy, configVersion, dailySpendUsd, ...change }) => {
        const { config, modelConfigVersion, harnessConfigVersion, ...version } = configVersion;
        return {
          ...change,
          changedBy: changedBy.name,
          dailySpendUsd: dailySpendUsd.toNumber(),
          version: {
            ...version,
            name: config.name,
            evaluated: evaluated.has(version.contentHash),
            archived: !!(
              modelConfigVersion.config.archivedAt || harnessConfigVersion.config.archivedAt
            ),
          },
        };
      });
      return {
        ...deployment,
        ...configVersion,
        evaluated: evaluated.has(configVersion.contentHash),
        ownerId: changes.find((c) => c.action === 'created')?.changedById ?? null,
        changes: history,
        dailySpendUsd: dailySpendUsd.toNumber(),
      };
    });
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
      if (restoredFromId || ('enabled' in input && input.enabled))
        await resolveDeployed(tx, d.projectId, configVersionId);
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
