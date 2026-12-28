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
import { digest, invalidKey } from './limits.js';

const call = z.strictObject({
  message: typedText.pipe(z.string().min(1)),
  session: z
    .string()
    .regex(/^[\w.-]{1,200}$/)
    .optional(),
  config: z
    .string()
    .regex(/^[a-z0-9-]+@[1-9]\d{0,8}$/)
    .optional(),
});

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

@Controller('v1/agents/:agentSlug')
@UseFilters(ChatErrors)
export class ApiController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Chats) private readonly chats: Chats,
  ) {}
  private async authenticate(slug: string, authorization?: string) {
    const token = /^Bearer (gof_[a-f0-9]{64})$/i.exec(authorization ?? '')?.[1];
    const key = token
      ? await this.db.apiKey.findUnique({ where: { hash: digest(token), revokedAt: null } })
      : null;
    const agent = key?.agentId
      ? await this.db.agent.findFirst({
          where: {
            id: key.agentId,
            slug,
            archivedAt: null,
            project: { archivedAt: null, demo: false },
          },
        })
      : null;
    if (!key || !agent) invalidKey();
    return { key, agent };
  }
  @Post('chat')
  @NeedsNoSignIn()
  @HttpCode(200)
  async send(
    @Param('agentSlug') slug: string,
    @Headers('authorization') authorization: string,
    @Body() body: unknown,
  ) {
    const { agent, key } = await this.authenticate(slug, authorization);
    const parsed = call.safeParse(body);
    if (!parsed.success)
      fail(422, 'config_cannot_run', 'Choose a valid message, session and config.');
    const input = parsed.data;
    const { projectId, id: agentId } = agent;
    let configVersionId: string | undefined;
    if (input.config) {
      const [name, version] = input.config.split('@');
      if (!name) missing();
      configVersionId =
        (
          await this.db.configVersion.findFirst({
            where: { config: { projectId, slug: name }, number: Number(version) },
          })
        )?.id ?? missing();
    }
    const { id, session, replyId } = await this.chats.start(
      projectId,
      null,
      { agentId, configVersionId },
      { keyId: key.id, session: input.session, message: input.message },
    );
    if (!replyId) missing();
    const row = await this.chats.wait(id, replyId);
    const { name, version, harness, model, memory } = visible(row.session.chat.config);
    return {
      session,
      reply: row.answer,
      files: files.parse(row.files).map((f) => f.path),
      config: { name, version, harness, model, memory },
      ...(key.details && {
        steps: row.events.map((e) => e.event),
        usage: await usage(this.db, row),
      }),
    };
  }
  @Get('sessions/:session/files/*path')
  @NeedsNoSignIn()
  async file(
    @Param() address: { agentSlug: string; session: string; path: string[] },
    @Headers('authorization') authorization: string,
  ) {
    const { key } = await this.authenticate(address.agentSlug, authorization);
    const row = await this.db.chatReply.findFirst({
      where: {
        session: { chat: { session: address.session, keyId: key.id } },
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
