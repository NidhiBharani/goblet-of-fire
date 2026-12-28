import { budgetMessage, exhausted } from '../experiments/project-budget.js';
import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { parseTrialSpec, type TraceEvent, type TrialOutput } from '@goblet/contracts';
import { z } from 'zod';
import { familySchema, pairSchema } from '../capabilities/capabilities.schema.js';
import { snapshot } from '../chat/config.js';
import { redact } from '../chat/chats.js';
import { replayStop } from '../chat/deployments.js';
import { Database } from '../database/database.js';
import { Prisma, type Chat, type ChatReply } from '../generated/prisma/client.js';
import { filesSchema } from '../profiles/profile.schema.js';
import { SETTINGS, type Settings } from '../settings.js';
import { limitsUnder } from './attempt-limits.js';
import { describeCall, inOrder, readEvent } from './attempt-trace.js';
import { PlatformFault } from './internal-call.js';
import { ModelGateway } from './model-gateway.js';
import { GATEWAY_ADDRESS, TrialContainers } from './trial-containers.js';

type Config = z.infer<typeof snapshot>;
// An ended chat still owns its gateway record until the worker accounts for its last reply.
export const unfinishedChat = {
  OR: [
    { state: { not: 'ended' } },
    { sessions: { some: { replies: { some: { seconds: null, failed: false } } } } },
  ],
};
const ended = { state: 'ended', reason: 'Reply failed' };
@Injectable()
export class ChatWorker implements OnApplicationBootstrap {
  private readonly active = new Set<string>();
  private readonly logger = new Logger(ChatWorker.name);
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(TrialContainers) private readonly containers: TrialContainers,
    @Inject(ModelGateway) private readonly gateway: ModelGateway,
  ) {}
  async onApplicationBootstrap() {
    const interrupted = await this.db.chat.updateManyAndReturn({
      where: { state: { not: 'ended' } },
      data: { state: 'ended', reason: 'Orchestrator restarted' },
    });
    for (const chat of interrupted) this.dispatch(chat);
    void this.watch();
  }
  private async watch() {
    for (;;) {
      try {
        const chats = await this.db.chat.findMany({ where: unfinishedChat });
        for (const chat of chats) this.dispatch(chat);
      } catch {
        this.logger.warn('Chat queue unavailable.');
      }
      await setTimeout(300);
    }
  }
  private dispatch(chat: Chat) {
    if (this.active.has(chat.id)) return;
    this.active.add(chat.id);
    void this.run(chat)
      .catch((error: unknown) => {
        this.report(chat.id, 'closing chat', error);
      })
      .finally(() => this.active.delete(chat.id));
  }
  private report(id: string, action: string, error: unknown) {
    // Error messages and stacks can include request bodies and credentials.
    const cause =
      error instanceof Prisma.PrismaClientKnownRequestError && /^P[0-9]{4}$/.test(error.code)
        ? error.code
        : error instanceof PlatformFault
          ? 'platform fault'
          : error instanceof z.ZodError
            ? 'invalid data'
            : 'unexpected error';
    this.logger.error(`Chat ${id} failed while ${action} (${cause}).`);
  }
  private pending(id: string) {
    return this.db.chatReply.findFirst({
      where: { session: { chatId: id }, seconds: null, failed: false },
      orderBy: [{ session: { number: 'asc' } }, { number: 'asc' }],
    });
  }
  private async cleanup(id: string) {
    for (;;) {
      try {
        await this.gateway.forget(id);
        await this.containers.remove(id);
        await this.containers.removeNetwork(id);
        return;
      } catch {
        await setTimeout(1000);
      }
    }
  }
  private async run(chat: Chat) {
    const { id } = chat;
    let action = 'reading config';
    try {
      if (chat.state === 'ended') return;
      const config = snapshot.parse(chat.config);
      action = 'creating network';
      const network = await this.containers.createNetwork(id, { egress: false });
      action = 'starting container';
      await this.containers.start(
        id,
        config.image,
        null,
        limitsUnder(this.settings.defaultTrialTerms),
        { egress: false },
      );
      await this.db.chat.updateMany({ where: { id, state: 'starting' }, data: { state: 'ready' } });
      let lines = 0;
      let replaying = false;
      for (;;) {
        action = 'reading chat and pending reply';
        const current = await this.db.chat.findUniqueOrThrow({ where: { id } });
        if (current.state === 'ended') break;
        if (current.state !== 'replying') {
          replaying = false;
          if (Date.now() - current.updatedAt.getTime() > this.settings.chatIdleMs) {
            await this.db.chat.updateMany({
              where: { id, state: 'ready', updatedAt: current.updatedAt },
              data: { state: 'ended', reason: 'Idle timeout' },
            });
          }
          await setTimeout(300);
          continue;
        }
        const reply = await this.pending(id);
        if (!reply) throw new Error('Missing reply');
        // A replay is admitted once, for its first reply. Each later one is a new spend.
        if (await exhausted(this.db, chat.projectId)) {
          await this.db.chat.updateMany({
            where: { id, state: 'replying' },
            data: { state: 'ended', reason: budgetMessage },
          });
          break;
        }
        const reason =
          replaying && chat.deploymentId
            ? await replayStop(this.db, chat.deploymentId, chat.configVersionId)
            : null;
        if (reason) {
          await this.db.chat.updateMany({
            where: { id, state: 'replying' },
            data: { state: 'ended', reason },
          });
          break;
        }
        action = 'preparing reply';
        const result = await this.reply(chat, config, network, reply, lines);
        lines = result.lines;
        action = 'collecting gateway record';
        const record = await this.gateway.revoke(id);
        action = 'saving reply';
        replaying = await this.store(
          chat,
          reply,
          inOrder(result.events, record.calls),
          record.over_budget || record.provider_fault ? null : result.output,
          (Date.now() - result.started) / 1000,
          result.token,
        );
        action = 'removing gateway record';
        await this.gateway.forget(id);
      }
    } catch (error) {
      this.report(id, action, error);
      await this.db.chat.updateMany({ where: { id, state: { not: 'ended' } }, data: ended });
    } finally {
      await this.finish(chat);
    }
  }
  private async finish(chat: Chat) {
    const { id } = chat;
    const reply = await this.pending(id);
    if (reply) {
      // Leave the record and pending reply for the next poll if recovery itself fails.
      const record = await this.gateway.recoverChat(id);
      // A crash between store and forget can leave the previous reply's record.
      if (record && (!record.replyId || record.replyId === reply.id))
        await this.store(chat, reply, record.calls, null, 0, '');
      await this.db.chatReply.updateMany({
        where: { session: { chatId: id }, seconds: null, failed: false },
        data: { failed: true },
      });
    }
    await this.cleanup(id);
  }
  private async prepare(config: Config) {
    const { profileVersionId, settings } = config;
    const profile = profileVersionId
      ? await this.db.behaviourProfileVersion.findUniqueOrThrow({
          where: { id: profileVersionId },
          include: { seedMemoryVersion: true },
        })
      : null;
    const skillIds = settings.skills === 'off' ? [] : (profile?.skillVersionIds ?? []);
    const skills = await this.db.skillVersion.findMany({
      where: { id: { in: skillIds } },
      include: { skill: true },
    });
    const seed =
      ['shared', 'on_from_seed'].includes(settings.memoryMode) && profile?.seedMemoryVersion?.text;
    const family = await this.db.modelEntryVersion.findUniqueOrThrow({
      where: { id: config.familyId },
    });
    const pair = config.pairId
      ? await this.db.capabilityEntry.findUniqueOrThrow({ where: { id: config.pairId } })
      : null;
    const thinking_param =
      (pair && pairSchema.parse(pair.entry).settings.thinking_effort?.param) ??
      familySchema.parse(family.capabilities).settings.thinking_effort?.param ??
      'reasoning_effort';
    return {
      thinking_param,
      settings: {
        model: config.model,
        temperature: settings.temperature,
        thinking_effort: settings.thinkingEffort,
        max_output_tokens: settings.maxOutputTokens,
      },
      step_budget: settings.stepBudget,
      token_budget: settings.tokenBudget,
      instructions: profile?.instructions ?? '',
      tools: settings.tools,
      memory: {
        on: settings.memoryMode !== 'off',
        files: seed ? [{ path: 'MEMORY.md', content: seed }] : [],
      },
      skills: {
        mode: settings.skills,
        profile: skillIds.map((id) => {
          const v = skills.find((s) => s.id === id);
          if (!v) throw new Error('Missing skill');
          return { name: v.skill.name, version: v.number, files: filesSchema.parse(v.files) };
        }),
      },
    };
  }
  private async reply(chat: Chat, config: Config, network: string, reply: ChatReply, skip: number) {
    const { id } = chat;
    const { thinking_param, ...parts } = await this.prepare(config);
    const { settings, step_budget, token_budget } = parts;
    const token = await this.gateway.issue({
      attempt: id,
      replyId: reply.id,
      network,
      settings,
      step_budget,
      token_budget,
      thinking_param,
    });
    const limits = limitsUnder(this.settings.defaultTrialTerms);
    const started = Date.now();
    const events: TraceEvent[] = [];
    let output: TrialOutput | null = null;
    let lines = 0;
    const stop = new AbortController();
    const monitor = this.monitor(
      id,
      stop,
      started + limits.timeLimitSeconds * 1000,
      limits.diskBytes,
    );
    try {
      await this.containers.nextMessage(
        id,
        parseTrialSpec({
          ...parts,
          chat_turn: reply.number,
          question: reply.text,
          later_sessions: [],
          starting_files: [],
          time_limit_seconds: limits.timeLimitSeconds,
          gateway_address: GATEWAY_ADDRESS,
          trial_token: token,
        }),
      );
      for await (const line of this.containers.readLines(id, stop.signal)) {
        if (++lines <= skip) continue;
        const event = readEvent(line);
        if (!event) continue;
        events.push(event);
        if (event.type === 'session_ended') {
          if (event.reason === 'finished') output = await this.containers.readOutput(id);
          break;
        }
      }
    } catch (error) {
      this.report(id, 'running harness', error);
      output = null;
    } finally {
      stop.abort();
      await monitor;
    }
    return { lines, events, output, started, token };
  }
  private async monitor(id: string, stop: AbortController, deadline: number, disk: number) {
    try {
      while (!stop.signal.aborted) {
        await setTimeout(500, undefined, { signal: stop.signal });
        const row = await this.db.chat.findUnique({ where: { id }, select: { state: true } });
        if (row?.state === 'ended' || Date.now() > deadline) break;
        const container = await this.containers.find(id);
        if (!container?.running || (await this.containers.diskUse(container)) > disk) break;
      }
    } catch {
      /* A lost monitor cannot guarantee the limits. */
    } finally {
      stop.abort();
    }
  }
  private async store(
    chat: Chat,
    reply: ChatReply,
    events: TraceEvent[],
    output: TrialOutput | null,
    seconds: number,
    token: string,
  ) {
    const clean = (s: string) => redact(token ? s.replaceAll(token, '[removed]') : s);
    const safe = (value: object) =>
      z
        .record(z.string(), z.json())
        .parse(
          JSON.parse(
            JSON.stringify(value, (field, v: unknown) =>
              /^(?:api[_-]?key|password|token|secret|authorization)$/i.test(field)
                ? '[removed]'
                : typeof v === 'string'
                  ? clean(v)
                  : v,
            ),
          ),
        );
    const answer = output?.final_answer;
    const replyId = reply.id;
    const purpose = chat.keyId ? 'api' : chat.deploymentId || chat.agentId ? 'chat' : 'playground';
    return this.db.$transaction(async (tx) => {
      // Serialize completion with End and key revocation. A late answer still has spend.
      const open = await tx.chat.updateMany({
        where: { id: chat.id, state: 'replying' },
        data: { state: 'replying' },
      });
      const failed = answer == null || !open.count;
      await tx.chatTraceEvent.createMany({
        data: events.map((event, i) => ({ replyId, position: i + 1, event: safe(event) })),
      });
      await tx.chatModelCall.createMany({
        data: events.flatMap((event, i) =>
          event.type === 'model_call'
            ? [{ replyId, position: i + 1, ...describeCall(event), purpose }]
            : [],
        ),
      });
      await tx.chatReply.update({
        where: { id: replyId },
        data: {
          seconds,
          failed,
          answer: failed ? null : clean(answer),
          files: failed ? [] : (output?.changed_files.map((f) => safe(f)) ?? []),
        },
      });
      const more = await tx.chatReply.count({
        where: { session: { chatId: chat.id }, seconds: null },
      });
      const data = failed
        ? ended
        : chat.oneShot
          ? { state: 'ended', reason: 'Reply complete' }
          : { state: more ? 'replying' : 'ready' };
      await tx.chat.updateMany({ where: { id: chat.id, state: 'replying' }, data });
      return more > 0;
    });
  }
}
