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
import { resolveDeployment } from './deployments.js';
import { ChatConfigs, deploymentSetup, fail, missing, type Tx } from './config.js';

const confirmed = z.literal(true);
const createSchema = z.strictObject({
  name: typedText.pipe(z.string().min(1).max(150)),
  channel: z.enum(['chat', 'api']),
  configVersionId: z.guid(),
  enabled: z.boolean(),
  confirmed,
});
const changeSchema = z.union([
  z.strictObject({ configVersionId: z.guid(), confirmed }),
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
  if (live && configVersionId) {
    const version = await tx.configVersion.findUniqueOrThrow({
      where: { id: configVersionId },
      include: { config: true },
    });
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
    const link = new URL('/projects/' + projectId + '/deployments', publicUrl);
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
          ' version ' +
          String(version.number) +
          '. Changed by ' +
          caller.name +
          '.\n' +
          link.href,
      });
  }
  return { ...d, dailySpendUsd: dailySpendUsd.toNumber() };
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
                config: { select: { name: true, projectId: true, archivedAt: true } },
              },
            },
          },
        },
        sharedAllowance: true,
      },
    });
    return deployments.map(
      ({ dailySpendUsd, sharedAllowance, changes, legacyProfiles, ...deployment }) => {
        const history = changes.map(({ changedBy, configVersion: v, dailySpendUsd, ...change }) => {
          const version = v?.config.projectId === projectId ? v : null;
          const profiles = version
            ? deploymentSetup.shape.settings.parse(version.settings).profiles
            : null;
          const frozen = legacyProfiles.find((p) => p.configVersionId === change.configVersionId);
          return {
            ...change,
            changedBy: changedBy.name,
            dailySpendUsd: dailySpendUsd?.toNumber() ?? null,
            profileVersionId:
              profiles?.mode === 'named'
                ? profiles.profileVersionId
                : (frozen?.profileVersionId ?? null),
            unresolved: profiles?.mode === 'each_agents_own' && !frozen,
            version: version
              ? {
                  name: version.config.name,
                  number: version.number,
                  archived: !!version.config.archivedAt,
                }
              : null,
          };
        });
        return {
          ...deployment,
          profileVersionId:
            history.find((c) => c.configVersionId === deployment.configVersionId)
              ?.profileVersionId ?? null,
          changes: history,
          dailySpendUsd: dailySpendUsd.toNumber(),
          sharedAllowance: sharedAllowance && {
            callsPerMinute: sharedAllowance.callsPerMinute,
            dailySpendUsd: sharedAllowance.dailySpendUsd.toNumber(),
          },
        };
      },
    );
  }

  @Post()
  @Needs('config.live', projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: createSchema }) input: z.infer<typeof createSchema>,
  ) {
    const { name, channel, configVersionId, enabled } = input;
    return this.db
      .$transaction(async (tx) => {
        await lock(tx, projectId);
        await this.configs.resolve(
          tx,
          projectId,
          { configVersionId },
          {
            frozen: null,
          },
        );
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
      } else if ('configVersionId' in input) configVersionId = input.configVersionId;
      const enabled = 'enabled' in input ? input.enabled : d.enabled;
      if (!('enabled' in input) || enabled) {
        if (!configVersionId) fail(409, 'no_config', 'Select a saved config version first.');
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
