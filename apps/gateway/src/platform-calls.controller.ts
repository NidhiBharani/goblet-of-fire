import { ProxyQueue } from './proxy-queue.js';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Headers,
  UnauthorizedException,
  Controller,
  Inject,
  Post,
  Res,
} from '@nestjs/common';
import { z } from 'zod';
import { noReply, OpenCall } from './attempts.js';
import { applySettings } from './issued-settings.js';
import type { ServerResponse } from 'node:http';
import { ProxyLink, whenClosed } from './proxy-link.js';
import { requestLimits, linkSchema, SETTINGS, modelUpstream, type Settings } from './settings.js';

const platformCall = z.object({
  link: linkSchema.optional(),
  model: z.string().min(1),
  request: z.object({
    messages: z
      .array(z.object({ role: z.enum(['system', 'user', 'assistant']), content: z.string() }))
      .min(1),
    response_format: z.record(z.string(), z.json()).optional(),
    temperature: z.number().optional(),
    max_tokens: z.int().positive().optional(),
    tools: z.array(z.json()).optional(),
    reasoning_effort: z.string().min(1).optional(),
  }),
});

/** The platform only asks for whole replies. No part of this interface is on a trial network. */
@Controller('platform-calls')
export class PlatformCallsController {
  constructor(
    @Inject(ProxyQueue) private readonly queue: ProxyQueue,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  private readonly tickets = new Map<
    string,
    {
      model: string;
      link: z.infer<typeof linkSchema> | undefined;
      remaining: number;
      calls: unknown[];
    }
  >();

  @Post('issue')
  issue(@Body() body: unknown) {
    const parsed = platformCall.omit({ request: true }).safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const token = randomUUID();
    const { model, link } = parsed.data;
    this.tickets.set(token, { model, link, remaining: 4, calls: [] });
    // A judge can make four calls. Include queue time and leave time to collect its records.
    const { silenceMs } = requestLimits(this.settings, link);
    const lifetime = Math.min(2_147_483_647, Math.max(20 * 60_000, 8 * silenceMs + 60_000));
    setTimeout(() => this.tickets.delete(token), lifetime).unref();
    return { token };
  }

  @Post('complete')
  async complete(
    @Headers('authorization') auth: string | undefined,
    @Body() request: unknown,
    @Res({ passthrough: true }) client: ServerResponse,
  ) {
    const ticket = this.tickets.get(auth?.replace(/^Bearer /, '') ?? '');
    if (!ticket || ticket.remaining <= 0) throw new UnauthorizedException();
    ticket.remaining--;
    const { call, response } = await this.answer(
      {
        model: ticket.model,
        link: ticket.link,
        request,
      },
      client,
    );
    ticket.calls.push(call);
    return response;
  }

  @Post('records')
  records(@Headers('authorization') auth: string | undefined) {
    const token = auth?.replace(/^Bearer /, '') ?? '';
    const ticket = this.tickets.get(token);
    if (!ticket) throw new UnauthorizedException();
    this.tickets.delete(token);
    return ticket.calls;
  }

  @Post()
  async answer(@Body() body: unknown, @Res({ passthrough: true }) client: ServerResponse) {
    const parsed = platformCall.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Invalid platform call.');
    const { link, model, request } = parsed.data;
    const upstream = modelUpstream(this.settings, model, link);
    const settings = {
      model,
      temperature: request.temperature ?? null,
      max_output_tokens: request.max_tokens ?? null,
      thinking_effort: request.reasoning_effort ?? null,
    };
    const call = new OpenCall(settings);
    const failed = { response: null, call: call.toRecord(noReply('provider_fault')) };
    if (upstream.kind === 'not_set') return failed;
    const limits = requestLimits(this.settings, link);
    this.queue.configure(limits.concurrency, limits.revision);
    const proxy = new ProxyLink(this.queue, upstream, limits.silenceMs);
    const signal = whenClosed(client);
    const answer = proxy.try({
      body: applySettings(request, settings, 'reasoning_effort'),
      session: randomUUID(),
      wantsUsage: true,
      signal,
    });
    const part = await answer.next().catch((error: unknown) => {
      if (signal.aborted) return null;
      throw error;
    });
    if (!part) return failed;
    if (!part.done) {
      await answer.return({ kind: 'fault', reason: 'unexpected stream', worthRetrying: false });
      return failed;
    }
    const outcome = part.value;
    if (outcome.kind !== 'finished')
      return {
        response: null,
        call: call.toRecord(
          noReply(outcome.kind === 'rejected' ? outcome.ending : 'provider_fault'),
        ),
      };
    return {
      response: z.json().parse(JSON.parse(outcome.rest)),
      call: call.toRecord(outcome.result),
    };
  }
}
