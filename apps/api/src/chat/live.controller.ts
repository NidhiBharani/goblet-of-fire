import { recordActivity } from '../platform/activity.js';
import { granting } from '../platform/roles.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { Controller, Get, Post, Delete, Put, Body, Param, Inject } from '@nestjs/common';
import { z } from 'zod';
import { Needs } from '../access/needs.js';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { checkTarget } from '../access/access.guard.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { Database } from '../database/database.js';
import { Emails } from '../email/emails.js';
import { typedText } from '../typed-text.js';
import { requireBuild } from '../adapters/builds.js';
import { AdapterSettings } from '../configs/adapter-settings.js';
import { storeLockedConfig, versionContent } from '../configs/create-config.js';
import { isId } from '../is-id.js';
import {
  agent,
  ChatConfigs,
  liveUsage,
  current,
  fail,
  missing,
  snapshot,
  visible,
  type Tx,
} from './config.js';
import { digest, limits } from './limits.js';

const keyFields = {
  deploymentId: true,
  id: true,
  name: true,
  details: true,
  createdAt: true,
  revokedAt: true,
} as const;
const keySchema = z.strictObject({
  name: typedText.pipe(z.string().min(1).max(150)),
  details: z.boolean(),
});
const limitsSchema = z.strictObject({
  callsPerMinute: z.int32().positive(),
  dailySpendUsd: z.number().nonnegative(),
});
const changeSchema = z
  .strictObject({
    configVersionId: z.guid().optional(),
    chatId: z.guid().optional(),
    confirmed: z.boolean().optional(),
  })
  .refine((x) => !!x.configVersionId !== !!x.chatId);
type Address = { projectId: string; agentId: string };
@Controller('projects/:projectId')
export class LiveController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ChatConfigs) private readonly configs: ChatConfigs,
    @Inject(AdapterSettings) private readonly adapters: AdapterSettings,
  ) {}
  @Get('agents/:agentId/api-keys')
  @Needs('api.manage', projectInAddress)
  async keys(@Param() { projectId, agentId }: Address) {
    await agent(this.db, projectId, agentId);
    return this.db.apiKey.findMany({ where: { agentId }, select: keyFields });
  }
  @Post('agents/:agentId/api-keys')
  @Needs('api.manage', projectInAddress)
  async issue(
    @CurrentCaller() caller: Caller,
    @Param() { projectId, agentId }: Address,
    @Body({ schema: keySchema }) input: z.infer<typeof keySchema>,
  ) {
    await agent(this.db, projectId, agentId);
    if (input.details) checkTarget(caller, 'chat.details', { projectId });
    const key = 'gof_' + randomBytes(32).toString('hex');
    const row = await this.db.apiKey.create({
      data: { ...input, agentId, hash: digest(key) },
      select: keyFields,
    });
    return { ...row, key };
  }
  @Delete('agents/:agentId/api-keys/:keyId')
  @Needs('api.manage', projectInAddress)
  async revoke(@Param() { projectId, agentId, keyId }: Address & { keyId: string }) {
    await agent(this.db, projectId, agentId);
    if (!isId(keyId)) missing();
    return this.db.$transaction(async (tx) => {
      const revokedAt = new Date();
      if (
        !(
          await tx.apiKey.updateMany({
            where: { id: keyId, agentId, revokedAt: null },
            data: { revokedAt },
          })
        ).count
      )
        missing();
      await tx.chat.updateMany({
        where: { keyId, state: { not: 'ended' } },
        data: { state: 'ended', reason: 'Key revoked' },
      });
      return { revokedAt };
    });
  }
  @Get('agents/:agentId/api-limits')
  @Needs('agent.view', projectInAddress)
  async read(@Param() { projectId, agentId }: Address) {
    await agent(this.db, projectId, agentId);
    return limits(this.db, agentId);
  }
  @Put('agents/:agentId/api-limits')
  @Needs('api.manage', projectInAddress)
  async set(
    @CurrentCaller() caller: Caller,
    @Param() address: Address,
    @Body({ schema: limitsSchema }) input: z.infer<typeof limitsSchema>,
  ) {
    const { projectId, agentId } = address;
    await agent(this.db, projectId, agentId);
    await this.db.$transaction(async (tx) => {
      await tx.apiLimits.upsert({
        where: { agentId },
        create: { agentId, ...input },
        update: input,
      });
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'setting_changed',
        targetKind: 'agent',
        targetId: agentId,
        targetName: 'API limits',
        projectId,
      });
    });
    return limits(this.db, agentId);
  }
  @Get('deployments')
  @Needs('agent.view', projectInAddress)
  async deployments(@Param('projectId') projectId: string) {
    const deployments = await this.db.deployment.findMany({
      where: { projectId },
      orderBy: [{ name: 'asc' }, { channel: 'asc' }],
      include: { changes: { orderBy: { id: 'desc' } }, sharedAllowance: true },
    });
    return deployments.map(({ dailySpendUsd, sharedAllowance, ...deployment }) => ({
      ...deployment,
      dailySpendUsd: dailySpendUsd.toNumber(),
      sharedAllowance: sharedAllowance && {
        callsPerMinute: sharedAllowance.callsPerMinute,
        dailySpendUsd: sharedAllowance.dailySpendUsd.toNumber(),
      },
    }));
  }
  @Get('live-configs')
  @Needs('agent.view', projectInAddress)
  async list(@Param('projectId') projectId: string) {
    const rows = await liveUsage(this.db, projectId);
    return Promise.all(
      rows.map(async ({ configVersionId, ...row }) => ({
        ...row,
        live: configVersionId ? await this.version(projectId, configVersionId) : null,
      })),
    );
  }
  private async version(projectId: string, id: string) {
    const v = await this.db.configVersion.findFirstOrThrow({
      where: { id, config: { projectId } },
      include: { config: true, harnessBuild: true, modelEntry: true },
    });
    const settings = snapshot.shape.settings.parse(v.settings);
    const reason = v.config.archivedAt
      ? 'Restore this archived config first.'
      : await this.configs.reason(this.db, { ...v, settings });
    return {
      configVersionId: id,
      name: v.config.name,
      slug: v.config.slug,
      version: v.number,
      harness: v.harnessBuild.name + ' ' + v.harnessBuild.version,
      model: v.modelEntry.name,
      settings,
      reason,
    };
  }
  @Get('agents/:agentId/live-config')
  @Needs('agent.view', projectInAddress)
  async history(@Param() { projectId, agentId }: Address) {
    await agent(this.db, projectId, agentId);
    const rows = await this.db.liveConfig.findMany({ where: { agentId }, orderBy: { id: 'desc' } });
    const currentId = await current(this.db, agentId);
    return Promise.all(
      rows.map(async (row, i) => ({
        ...row,
        state: i === 0 && row.configVersionId === currentId ? 'live' : 'previous',
        changedBy: (await this.db.account.findUniqueOrThrow({ where: { id: row.changedById } }))
          .name,
        config: await this.version(projectId, row.configVersionId),
      })),
    );
  }
  @Post('agents/:agentId/live-config')
  @Needs('config.live', projectInAddress)
  async publish(
    @Param() address: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: changeSchema }) change: z.infer<typeof changeSchema>,
  ) {
    const { projectId, agentId } = address;
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Project" WHERE id=${projectId}::uuid FOR UPDATE`;
      const a = await agent(tx, projectId, agentId);
      if (a.archivedAt) missing();
      const id = change.chatId
        ? await this.save(tx, address, change.chatId, caller)
        : change.configVersionId;
      const { config, configVersionId } = await this.configs.resolve(
        tx,
        projectId,
        agentId,
        id,
        undefined,
        409,
      );
      if (!configVersionId) missing();
      if (config.profileVersionId && !change.confirmed) {
        const p = await tx.behaviourProfileVersion.findUniqueOrThrow({
          where: { id: config.profileVersionId },
          include: { seedMemoryVersion: true },
        });
        const support = (
          await this.adapters.profileSupport(tx, p.seedMemoryVersion?.text ?? '')
        ).find((b) => b.harnessBuildId === config.harnessBuildId);
        const omitted = [];
        if (
          p.seedMemoryVersion &&
          (!support?.seedMemory ||
            support.overLimit ||
            !['shared', 'on_from_seed'].includes(config.memory))
        )
          omitted.push('seed memory');
        if (p.instructions && !support?.instructions) omitted.push('instructions');
        if (p.skillVersionIds.length && (!support?.skills || config.settings.skills === 'off'))
          omitted.push('skills');
        if (omitted.length)
          fail(409, 'profile_left_out', 'Confirm the omitted parts of the profile.', { omitted });
      }
      const row = await tx.liveConfig.create({
        data: { agentId, configVersionId, changedById: caller.id },
      });
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'config_made_live',
        projectId,
        targetKind: 'config_version',
        targetId: configVersionId,
        targetName: config.name,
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
      for (const { email } of people)
        await Emails.queue(tx, {
          kind: 'live_config_change',
          projectId,
          to: email,
          text:
            a.name +
            ' now uses ' +
            config.name +
            ' version ' +
            String(config.version) +
            '. Changed by ' +
            caller.name +
            '.',
        });
      return { ...row, state: 'live', config: visible(config) };
    });
  }
  private async save(tx: Tx, { projectId, agentId }: Address, id: string, caller: Caller) {
    const chat =
      (await tx.chat.findFirst({ where: { id, projectId, agentId, accountId: caller.id } })) ??
      missing();
    if (chat.configVersionId) return chat.configVersionId;
    const config = snapshot.parse(chat.config);
    const version = {
      settings: config.settings,
      harnessBuild: await requireBuild(tx, config.harnessBuildId),
      modelEntry: await tx.modelEntry.findUniqueOrThrow({ where: { id: config.modelEntryId } }),
      note: 'Saved from chat',
    };
    const known = await tx.configVersion.findFirst({
      where: {
        config: { projectId, archivedAt: null },
        contentHash: versionContent(version).contentHash,
        harnessBuildId: config.harnessBuildId,
        modelEntryId: config.modelEntryId,
      },
    });
    if (known) return known.id;
    checkTarget(caller, 'config.edit', { projectId });
    const saved = await storeLockedConfig(tx, {
      ...version,
      projectId,
      createdById: caller.id,
      savedById: caller.id,
      name: 'Chat ' + randomUUID().slice(0, 8),
    });
    return (await tx.configVersion.findFirstOrThrow({ where: { configId: saved.id } })).id;
  }
}
