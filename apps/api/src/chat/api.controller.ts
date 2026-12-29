import {
  Body,
  Catch,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  Param,
  Post,
  Query,
  StreamableFile,
  UseFilters,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { NextFunction, Response, Request } from 'express';
import { z } from 'zod';
import { NeedsNoSignIn } from '../access/needs.js';
import { Database } from '../database/database.js';
import { typedText } from '../typed-text.js';
import { Chats, files, usage } from './chats.js';
import { fail, missing, visible } from './config.js';
import { digest, invalidKey } from './api-key-auth.js';

const call = z.strictObject({
  message: typedText.pipe(z.string().min(1)),
  session: z
    .string()
    .regex(/^[\w.-]{1,200}$/)
    .optional(),
});

type Address = { deploymentId: string } | { agentSlug: string };

function hasOverride(value: unknown) {
  return (
    !!value &&
    typeof value === 'object' &&
    [
      'config',
      'configVersionId',
      'setup',
      'modelConfigVersionId',
      'harnessConfigVersionId',
      'overrides',
    ].some((name) => Object.hasOwn(value, name))
  );
}

export function chatBodyError(error: unknown, _req: Request, res: Response, next: NextFunction) {
  const parsed = z.object({ type: z.string() }).safeParse(error);
  if (parsed.success && parsed.data.type === 'entity.parse.failed')
    res.status(400).json({ error: { code: 'invalid_json', message: 'Send valid JSON.' } });
  else if (parsed.success && parsed.data.type === 'entity.too.large')
    res.status(413).json({ error: { code: 'body_too_large', message: 'Request body too large.' } });
  else next(error);
}

@Catch(HttpException)
export class ChatErrors implements ExceptionFilter {
  catch(error: HttpException, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const body = error.getResponse();
    const result = z
      .object({ code: z.string(), message: z.string(), retryAfter: z.number().optional() })
      .safeParse(body);
    if (result.success && result.data.retryAfter)
      response.setHeader('Retry-After', String(result.data.retryAfter));
    const external = http.getRequest<Request>().path.startsWith('/api/v1/');
    const detail = result.success
      ? { code: result.data.code, message: result.data.message }
      : { code: 'config_cannot_run', message: 'Invalid request.' };
    response.status(error.getStatus()).json(external ? { error: detail } : body);
  }
}

@Controller(['v1/deployments/:deploymentId', 'v1/agents/:agentSlug'])
@UseFilters(ChatErrors)
export class ApiController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Chats) private readonly chats: Chats,
  ) {}
  private async authenticate(address: Address, authorization?: string) {
    const token = /^Bearer (gof_[a-f0-9]{64})$/i.exec(authorization ?? '')?.[1];
    if (!token) invalidKey();
    const key = await this.db.apiKey.findUnique({
      where: {
        hash: digest(token),
        revokedAt: null,
        legacyArchivedAt: null,
        deployment: {
          channel: 'api',
          archivedAt: null,
          project: { archivedAt: null, demo: false },
        },
      },
      select: {
        id: true,
        details: true,
        deployment: { select: { id: true, projectId: true, legacyAgentId: true, slug: true } },
      },
    });
    const deployment = key?.deployment;
    if (!key || !deployment) invalidKey();
    // Old addresses were unique only within a project. The key identifies the project.
    if ('deploymentId' in address) {
      if (address.deploymentId !== deployment.id) invalidKey();
    } else if (!deployment.legacyAgentId || address.agentSlug !== deployment.slug) invalidKey();
    return { key, projectId: deployment.projectId, deploymentId: deployment.id };
  }
  @Post('chat')
  @NeedsNoSignIn()
  @HttpCode(200)
  async send(
    @Param() address: Address,
    @Query() query: unknown,
    @Headers('authorization') authorization: string,
    @Body() body: unknown,
  ) {
    const { key, projectId, deploymentId } = await this.authenticate(address, authorization);
    if (hasOverride(body) || hasOverride(query))
      fail(
        422,
        'config_override',
        'Remove the config override. The deployment selects both versions.',
      );
    const parsed = call.safeParse(body);
    if (!parsed.success) fail(422, 'invalid_request', 'Send a message and an optional session.');
    const input = parsed.data;
    const { id, session, replyId } = await this.chats.start(
      projectId,
      null,
      { deploymentId },
      { keyId: key.id, session: input.session, message: input.message },
    );
    if (!replyId) missing();
    const row = await this.chats.wait(id, replyId);
    const { name, version, harness, model, memory, modelConfigVersionId, harnessConfigVersionId } =
      visible(row.session.chat.config);
    return {
      session,
      reply: row.answer,
      files: files.parse(row.files).map((f) => f.path),
      config: {
        name,
        ...(modelConfigVersionId ? { modelConfigVersionId, harnessConfigVersionId } : { version }),
        harness,
        model,
        memory,
      },
      ...(key.details && {
        steps: row.events.map((e) => e.event),
        usage: await usage(this.db, row),
      }),
    };
  }
  @Get('sessions/:session/files/*path')
  @NeedsNoSignIn()
  async file(
    @Param() address: Address & { session: string; path: string[] },
    @Headers('authorization') authorization: string,
  ) {
    const { key, projectId, deploymentId } = await this.authenticate(address, authorization);
    const row = await this.db.chatReply.findFirst({
      where: {
        session: { chat: { projectId, deploymentId, session: address.session, keyId: key.id } },
        failed: false,
        seconds: { not: null },
      },
      orderBy: { createdAt: 'desc' },
    });
    const path = address.path.join('/');
    const file = files.parse(row?.files ?? []).find((f) => f.path === path);
    if (!file || file.content === null) missing();
    return new StreamableFile(Buffer.from(file.content), {
      type: 'application/octet-stream',
      disposition: 'attachment',
    });
  }
}
