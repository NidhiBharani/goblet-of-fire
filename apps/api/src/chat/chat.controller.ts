import { ChatErrors } from './api.controller.js';
import { UseFilters } from '@nestjs/common';
import { Body, Controller, Get, Post, Param, Inject, HttpCode, Sse } from '@nestjs/common';
import { timer, concatMap, takeWhile, map } from 'rxjs';
import { z } from 'zod';
import { CurrentCaller, projectGrants, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { configOptions } from '../capabilities/check-config.js';
import { isId } from '../is-id.js';
import { readHarnessConfigs, readModelConfigs } from '../configs/components.js';
import { configSelectionSchema } from '../configs/config.schema.js';
import { eligible, conversationConfig, missing, visible } from './config.js';
import { deployedProfile, deploymentProfileSelection } from './deployments.js';
import { continuing, Chats, messageSchema, owned, startSchema, usage } from './chats.js';

function showHarness(caller: Caller, projectId: string) {
  return caller.admin || projectGrants(caller, projectId)['config.view'] === 'yes';
}

type Address = { projectId: string; chatId: string };
@Controller('projects/:projectId')
@UseFilters(ChatErrors)
export class ChatController {
  constructor(
    @Inject(Database) private readonly db: Database,

    @Inject(Chats) private readonly chats: Chats,
  ) {}
  @Get('chat-options')
  @Needs('chat.use', projectInAddress)
  async options(@Param('projectId') projectId: string, @CurrentCaller() caller: Caller) {
    // Chat members need the selected version and state, without deployment management access.
    const deployments = await this.db.deployment.findMany({
      where: { projectId, channel: 'chat' },
      select: {
        id: true,
        name: true,
        configVersionId: true,
        enabled: true,
        ...deploymentProfileSelection,
        configVersion: {
          select: {
            settings: true,
            modelConfigVersionId: true,
            harnessConfigVersionId: true,
            config: { select: { name: true } },
          },
        },
      },
      orderBy: { name: 'asc' },
    });
    const [models, harnesses] = await Promise.all([
      readModelConfigs(this.db, projectId),
      readHarnessConfigs(this.db, projectId),
    ]);
    const details = showHarness(caller, projectId);
    return {
      deployments: deployments.map(({ configVersion, legacyProfiles, ...d }) => ({
        ...d,
        ...deployedProfile(configVersion, d.configVersionId, legacyProfiles),
        modelConfigVersionId: configVersion?.modelConfigVersionId ?? null,
        harnessConfigVersionId: configVersion?.harnessConfigVersionId ?? null,
        configName: configVersion?.config.name ?? null,
      })),
      modelConfigs: models.map(
        ({ versionId, name, number, configId, modelEntryVersionId, model, settings }) => ({
          versionId,
          name,
          number,
          configId,
          modelEntryVersionId,
          model,
          settings,
        }),
      ),
      harnessConfigs: harnesses.map(
        ({ versionId, name, number, configId, harnessBuildId, harness, settings }) => ({
          versionId,
          name,
          number,
          configId,
          harnessBuildId,
          harness,
          settings: details
            ? settings
            : {
                stepBudget: settings.stepBudget,
                tokenBudget: settings.tokenBudget,
                skills: settings.skills,
                memoryMode: settings.memoryMode,
                tools: settings.tools,
              },
        }),
      ),
    };
  }
  @Post('chat-options')
  @Needs('chat.use', projectInAddress)
  async preview(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Body({ schema: configSelectionSchema }) input: z.infer<typeof configSelectionSchema>,
  ) {
    const resolved = await eligible(this.db, projectId, input, 422);
    const { options } = await configOptions(this.db, resolved);
    return {
      ...visible(conversationConfig(resolved).config, showHarness(caller, projectId)),
      warnings: resolved.warnings,
      options,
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
    return this.chats.read(projectId, caller.id, id, showHarness(caller, projectId));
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
        config: visible(config, showHarness(caller, projectId)),
      }),
    );
  }
  @Get('chats/:chatId')
  @Needs('chat.use', projectInAddress)
  read(@Param() a: Address, @CurrentCaller() caller: Caller) {
    return this.chats.read(a.projectId, caller.id, a.chatId, showHarness(caller, a.projectId));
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
