import { ChatErrors } from './api.controller.js';
import { UseFilters } from '@nestjs/common';
import {
  Body,
  Controller,
  Get,
  Post,
  Param,
  Query,
  Inject,
  HttpCode,
  Sse,
  BadRequestException,
} from '@nestjs/common';
import { timer, concatMap, takeWhile, map } from 'rxjs';
import { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { configOptions } from '../capabilities/check-config.js';
import { isId } from '../is-id.js';
import { profileCapabilities } from '../configs/adapter-settings.js';
import { incompatibleProfile, profileRequirements } from '../configs/lock-profiles.js';
import { agent, buildReason, ChatConfigs, current, missing, snapshot, visible } from './config.js';
import { continuing, Chats, messageSchema, owned, startSchema, usage } from './chats.js';

type Address = { projectId: string; chatId: string };
@Controller('projects/:projectId')
@UseFilters(ChatErrors)
export class ChatController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ChatConfigs) private readonly configs: ChatConfigs,
    @Inject(Chats) private readonly chats: Chats,
  ) {}
  @Get('chat-options')
  @Needs('chat.use', projectInAddress)
  async options(@Param('projectId') projectId: string, @Query('agentId') agentId?: string) {
    if (agentId) await agent(this.db, projectId, agentId);
    // Chat members need the selected version and state, without deployment management access.
    const deployments = await this.db.deployment.findMany({
      where: { projectId, channel: 'chat' },
      select: { id: true, name: true, configVersionId: true, enabled: true },
      orderBy: { name: 'asc' },
    });
    const agents = await this.db.agent.findMany({
      where: { projectId, archivedAt: null },
      select: { id: true, name: true, slug: true, profileId: true },
    });
    const builds = await this.db.harnessBuild.findMany({ include: { status: true } });
    const models = await this.db.modelEntry.findMany({
      select: { id: true, name: true, state: true },
    });
    const versions = await this.db.configVersion.findMany({
      where: { config: { projectId, archivedAt: null } },
      include: { config: true },
    });
    const configs = await Promise.all(
      versions.map(async (v) => {
        const settings = snapshot.shape.settings.parse(v.settings);
        return {
          configVersionId: v.id,
          name: v.config.name,
          slug: v.config.slug,
          version: v.number,
          harnessBuildId: v.harnessBuildId,
          modelEntryId: v.modelEntryId,
          settings,
          reason: await this.configs.reason(this.db, { ...v, settings }),
        };
      }),
    );
    const pairs = [];
    for (const b of builds)
      for (const m of models) {
        const ids = { harnessBuildId: b.id, modelEntryId: m.id };
        try {
          const { options } = await configOptions(this.db, ids);
          pairs.push({
            ...ids,
            options,
            reason:
              buildReason(b.status) ??
              (m.state !== 'approved'
                ? m.name + ' is ' + m.state + '.'
                : options.toolCalls?.allowed
                  ? null
                  : (options.toolCalls?.reason ?? 'Tool calls are unknown.')),
          });
        } catch (error) {
          if (!(error instanceof BadRequestException)) throw error;
          pairs.push({ ...ids, options: {}, reason: error.message });
        }
      }
    const choices = await this.db.behaviourProfile.findMany({
      where: { projectId, archivedAt: null },
      select: {
        id: true,
        name: true,
        versions: { select: { id: true, number: true, ...profileRequirements } },
      },
    });
    const support = await Promise.all(
      builds.map(async (build) => ({
        build,
        capabilities: await profileCapabilities(this.db, build),
      })),
    );
    // Only names, version numbers and compatibility are public to Chat users.
    const profiles = choices.map(({ id, name, versions }) => ({
      id,
      name,
      versions: versions.map((v) => {
        const refusals: Record<string, string> = {};
        for (const { build, capabilities } of support) {
          const why = incompatibleProfile(v, build, capabilities);
          if (why) refusals[build.id] = why;
        }
        return { id: v.id, number: v.number, refusals };
      }),
    }));
    return {
      agents,
      deployments,
      profiles,
      configs,
      pairs,
      liveConfigVersionId: agentId ? ((await current(this.db, agentId)) ?? null) : null,
      harnessBuilds: builds.map(({ id, name, version, status }) => ({
        id,
        name,
        version,
        reason: buildReason(status),
      })),
      models: models.map(({ id, name, state }) => ({
        id,
        name,
        reason: state === 'approved' ? null : name + ' is ' + state + '.',
      })),
    };
  }
  @Post('chats')
  @Needs('chat.use', projectInAddress)
  async start(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: startSchema }) input: z.infer<typeof startSchema>,
  ) {
    const { id } = await this.chats.start(projectId, caller.id, input);
    return this.chats.read(projectId, caller.id, id);
  }
  @Get('chats')
  @Needs('chat.use', projectInAddress)
  async list(@Param('projectId') projectId: string, @CurrentCaller() caller: Caller) {
    const rows = await this.db.chat.findMany({
      where: { projectId, accountId: caller.id, keyId: null },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map(
      ({ id, agentId, deploymentId, createdAt, state, reason, configVersionId, config }) => ({
        id,
        deploymentId,
        createdAt,
        agentId,
        state,
        reason,
        configVersionId,
        config: visible(config),
      }),
    );
  }
  @Get('chats/:chatId')
  @Needs('chat.use', projectInAddress)
  read(@Param() a: Address, @CurrentCaller() caller: Caller) {
    return this.chats.read(a.projectId, caller.id, a.chatId);
  }
  @Post('chats/:chatId/messages')
  @Needs('chat.use', projectInAddress)
  @HttpCode(202)
  async message(
    @Param() a: Address,
    @CurrentCaller() caller: Caller,
    @Body({ schema: messageSchema }) input: z.infer<typeof messageSchema>,
  ) {
    const { replyId } = await this.chats.message(a.projectId, caller.id, a.chatId, input.text);
    return { replyId };
  }
  @Post('chats/:chatId/sessions')
  @Needs('chat.use', projectInAddress)
  async session(@Param() a: Address, @CurrentCaller() caller: Caller) {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(63301)`;
      const chat = await owned(tx, a.projectId, caller.id, a.chatId);
      await continuing(tx, chat);
      await tx.chat.update({ where: { id: chat.id }, data: { updatedAt: new Date() } });
      return tx.chatSession.create({ data: { chatId: chat.id, number: chat.sessions.length + 1 } });
    });
  }
  @Post('chats/:chatId/end')
  @Needs('chat.use', projectInAddress)
  async end(@Param() a: Address, @CurrentCaller() caller: Caller) {
    const { id } = await owned(this.db, a.projectId, caller.id, a.chatId);
    await this.db.chat.updateMany({
      where: { id, state: { not: 'ended' } },
      data: { state: 'ended', reason: 'Ended by owner' },
    });
    return this.read(a, caller);
  }
  @Sse('chats/:chatId/progress')
  @Needs('chat.use', projectInAddress)
  async follow(@Param() a: Address, @CurrentCaller() caller: Caller) {
    const { id } = await owned(this.db, a.projectId, caller.id, a.chatId);
    return timer(0, 500).pipe(
      concatMap(() =>
        this.db.chat.findUniqueOrThrow({
          where: { id },
          select: { id: true, state: true, reason: true },
        }),
      ),
      takeWhile((data) => data.state !== 'ended', true),
      map((data) => ({ data })),
    );
  }
  @Get('chats/:chatId/replies/:replyId/details')
  @Needs('chat.details', projectInAddress)
  async details(@Param() a: Address & { replyId: string }, @CurrentCaller() caller: Caller) {
    await owned(this.db, a.projectId, caller.id, a.chatId);
    if (!isId(a.replyId)) missing();
    const row =
      (await this.db.chatReply.findFirst({
        where: { id: a.replyId, session: { chatId: a.chatId } },
        include: { events: { orderBy: { position: 'asc' } } },
      })) ?? missing();
    const steps = row.events.map((e) => e.event);
    const select = (prefix: string) =>
      steps.filter(
        (event) => z.object({ type: z.string().startsWith(prefix) }).safeParse(event).success,
      );
    return {
      steps,
      memory: select('memory_'),
      tools: select('tool_'),
      skills: select('skill_'),
      ...(await usage(this.db, row)),
    };
  }
}
