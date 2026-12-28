import { admitSpend } from '../experiments/project-budget.js';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Database } from '../database/database.js';
import { SETTINGS, type Settings } from '../settings.js';
import { isId } from '../is-id.js';
import { typedText } from '../typed-text.js';
import { chatCalls, totalCost } from '../experiments/priced-calls.js';
import {
  ChatConfigs,
  eligible,
  checkConversation,
  fail,
  missing,
  conversationConfig,
  visible,
  type Tx,
} from './config.js';
import { admitDeployment, requireDeployment, resolveDeployment } from './deployments.js';
import type { Deployment } from '../generated/prisma/client.js';
import { invalidKey } from './api-key-auth.js';

import { configSelectionSchema } from '../configs/config.schema.js';

const replayOf = z.guid().optional();
export const startSchema = z.union([
  z.strictObject({ deploymentId: z.guid(), replayOf }),
  configSelectionSchema.extend({ replayOf }),
]);
export const messageSchema = z.strictObject({ text: typedText.pipe(z.string().min(1)) });
export const files = z.array(z.object({ path: z.string(), content: z.string().nullable() }));
export async function usage(db: Tx, { id, seconds }: { id: string; seconds: number | null }) {
  const rows = await db.$queryRaw`
    SELECT CASE WHEN COUNT(i)=COUNT(*) AND COUNT(o)=COUNT(*)
                THEN COALESCE(SUM(i)+SUM(o),0)::float8 END AS tokens,
           CASE WHEN COUNT(*)>0 THEN ${totalCost} END AS cost
    FROM (${chatCalls}) calls WHERE "replyId"=${id}::uuid`;
  const totals = z
    .tuple([z.object({ tokens: z.number().nullable(), cost: z.number().nullable() })])
    .parse(rows)[0];
  return { seconds, ...totals };
}
const sessions = {
  orderBy: { number: 'asc' },
  include: { replies: { orderBy: { number: 'asc' } } },
} as const;
export async function owned(tx: Tx, projectId: string, accountId: string, id: string) {
  if (!isId(id)) missing();
  return (
    (await tx.chat.findFirst({
      where: { id, projectId, accountId, keyId: null },
      include: { sessions, deployment: { select: { name: true } } },
    })) ?? missing()
  );
}
type Conversation = Omit<Awaited<ReturnType<typeof owned>>, 'deployment'>;

/** Sessions and turns both continue the original conversation, never a different version. */
export async function continuing(tx: Tx, chat: Conversation, api?: Deployment) {
  const deployment =
    api ??
    (chat.deploymentId
      ? await requireDeployment(tx, chat.projectId, chat.deploymentId, 'chat')
      : null);
  if (!deployment && (chat.agentId || chat.keyId)) missing();
  if (chat.state === 'ended') fail(409, 'chat_ended', 'This chat has ended.');
  if (chat.state === 'replying') fail(409, 'reply_going', 'A reply is already in progress.');
  if (deployment && chat.configVersionId !== deployment.configVersionId)
    fail(
      409,
      'deployment_changed',
      api
        ? 'The deployment changed version. Use a new session.'
        : 'The deployment changed version. Start a new chat or replay these messages.',
    );
  if (!api) await checkConversation(tx, chat.projectId, chat.config);
  return deployment;
}
/** Removes what can only be a key. Other text is left alone: people chat about code and passwords. */
export function redact(text: string) {
  return text
    .replaceAll('\0', '')
    .toWellFormed()
    .replace(/\b(?:gof_[a-f0-9]{64}|sk-[\w-]{20,})\b/gi, '[removed]');
}
type AppCall = { keyId: string; session?: string | undefined; message: string };
@Injectable()
export class Chats {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ChatConfigs) private readonly configs: ChatConfigs,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  async start(
    projectId: string,
    accountId: string | null,
    input: z.infer<typeof startSchema>,
    app?: AppCall,
  ) {
    return this.db.$transaction(async (tx) => {
      // Serialize admission only. A slow harness never holds this lock.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(63301)`;
      const deploymentId = 'deploymentId' in input ? input.deploymentId : null;
      const { replayOf } = input;
      if (app && !deploymentId) invalidKey();
      const deployment = deploymentId
        ? await requireDeployment(tx, projectId, deploymentId, app ? 'api' : 'chat')
        : null;
      // Revocation ends every open chat for the key. It must either see
      // this chat or commit before admission checks the key again.
      if (app) {
        const active = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM "ApiKey" WHERE id=${app.keyId}::uuid AND "deploymentId"=${deploymentId}::uuid
          AND "revokedAt" IS NULL AND "legacyArchivedAt" IS NULL FOR SHARE`;
        if (!active.length) invalidKey();
      }
      await admitSpend(tx, projectId);
      const selected =
        'deploymentId' in input
          ? await resolveDeployment(tx, this.configs, deployment ?? missing())
          : conversationConfig(await eligible(tx, projectId, input, 422), null, input.overrides);
      if (app?.session && deployment) {
        const open = await tx.chat.findFirst({
          where: {
            projectId,
            deploymentId,
            keyId: app.keyId,
            session: app.session,
            state: { not: 'ended' },
          },
          orderBy: { updatedAt: 'desc' },
          include: { sessions },
        });
        if (open) return this.enqueue(tx, open, app.message, deployment);
      }
      if (
        (await tx.chat.count({ where: { state: { not: 'ended' } } })) >=
        this.settings.concurrentChats
      )
        fail(503, 'chats_busy', 'All chat containers are busy. End a chat or try again later.');
      const previous =
        replayOf && accountId ? await owned(tx, projectId, accountId, replayOf) : null;
      if (previous && previous.deploymentId !== deploymentId) missing();
      const groups = previous
        ? previous.sessions.map((s) => s.replies.map((r) => r.text))
        : [app ? [app.message] : []];
      const count = groups.flat().length;
      if (deployment) await admitDeployment(tx, deployment, count);
      const chat = await tx.chat.create({
        data: {
          projectId,
          deploymentId,
          accountId,
          ...selected,
          keyId: app?.keyId ?? null,
          session: app ? (app.session ?? randomUUID()) : null,
          oneShot: !!app && !app.session,
          state: count ? 'replying' : 'starting',
          sessions: {
            create: groups.map((group, i) => ({
              number: i + 1,
              replies: {
                create: group.map((text, j) => ({ text: redact(text), number: j + 1 })),
              },
            })),
          },
        },
        include: { sessions },
      });
      return { id: chat.id, replyId: chat.sessions[0]?.replies[0]?.id, session: chat.session };
    });
  }
  async message(projectId: string, accountId: string, id: string, text: string) {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(63301)`;
      const chat = await owned(tx, projectId, accountId, id);
      await admitSpend(tx, projectId);
      return this.enqueue(tx, chat, text);
    });
  }
  private async enqueue(tx: Tx, chat: Conversation, text: string, api?: Deployment) {
    const { id } = chat;
    const deployment = await continuing(tx, chat, api);
    const s = chat.sessions.at(-1) ?? missing();
    if (deployment) await admitDeployment(tx, deployment, 1);
    if (
      !(
        await tx.chat.updateMany({
          where: { id, state: { in: ['starting', 'ready'] } },
          data: { state: 'replying' },
        })
      ).count
    )
      fail(409, 'reply_going', 'The chat changed. Try again.');
    const reply = await tx.chatReply.create({
      data: {
        sessionId: s.id,
        text: redact(text),
        number: s.replies.length + 1,
      },
    });
    return { id, replyId: reply.id, session: chat.session };
  }
  async read(projectId: string, accountId: string, id: string, showHarness: boolean) {
    const chat = await owned(this.db, projectId, accountId, id);
    return {
      id,
      agentId: chat.agentId,
      deploymentId: chat.deploymentId,
      deploymentName: chat.deployment?.name ?? null,
      configVersionId: chat.configVersionId,
      config: visible(chat.config, showHarness),
      state: chat.state,
      reason: chat.reason,
      sessions: chat.sessions.map((s) => ({
        id: s.id,
        number: s.number,
        replies: s.replies.map((r) => ({
          id: r.id,
          text: r.text,
          reply: r.answer,
          files: r.files,
          failed: r.failed,
        })),
      })),
    };
  }
  async wait(id: string, replyId: string) {
    const until = Date.now() + this.settings.defaultTrialTerms.timeLimitMinutes * 60000 + 30000;
    const read = () =>
      this.db.chatReply.findUniqueOrThrow({
        where: { id: replyId },
        include: {
          session: { include: { chat: true } },
          events: { orderBy: { position: 'asc' } },
        },
      });
    while (Date.now() < until) {
      const reply = await read();
      if (reply.failed) break;
      if (reply.seconds !== null) return reply;
      if (reply.session.chat.state === 'ended') break;
      await setTimeout(200);
    }
    await this.db.chat.updateMany({
      where: {
        id,
        state: 'replying',
        sessions: { some: { replies: { some: { id: replyId, seconds: null } } } },
      },
      data: { state: 'ended', reason: 'Reply failed' },
    });
    // The worker may have committed between reading the reply and reading its chat.
    const final = await read();
    if (!final.failed && final.seconds !== null) return final;
    return fail(502, 'reply_failed', 'The agent could not finish this reply.');
  }
}
