import type { IncomingMessage, ServerResponse } from 'node:http';
import { Body, Controller, Inject, Post, Req, Res } from '@nestjs/common';
import { z } from 'zod';
import { Attempts } from './attempts.js';
import { invalidRequest, invalidToken, sendError } from './chat-error.js';
import { chatRequest, ModelCalls } from './model-calls.js';

/** The chat interface, for the harness in a trial's container. */
@Controller()
export class ChatController {
  constructor(
    @Inject(Attempts) private readonly attempts: Attempts,
    @Inject(ModelCalls) private readonly modelCalls: ModelCalls,
  ) {}

  @Post('v1/chat/completions')
  async answer(
    @Body() body: unknown,
    @Req() { headers, socket }: IncomingMessage,
    @Res() response: ServerResponse,
  ): Promise<void> {
    const token = /^Bearer (\S+)$/i.exec(headers.authorization ?? '')?.[1] ?? '';
    const attempt = this.attempts.admit(token, socket.remoteAddress ?? '');
    if (!attempt) {
      sendError(response, invalidToken);
      return;
    }
    const request = chatRequest.safeParse(body);
    if (!request.success) {
      sendError(response, invalidRequest(z.prettifyError(request.error)));
      return;
    }
    await this.modelCalls.answer(attempt, request.data, response);
  }
}
