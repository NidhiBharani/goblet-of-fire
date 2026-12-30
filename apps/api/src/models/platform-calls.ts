import { admitSpend } from '../experiments/project-budget.js';
import { BadGatewayException, BadRequestException, Inject, Injectable } from '@nestjs/common';
import { parseTraceEvent } from '@goblet/contracts';
import { z } from 'zod';
import { Database } from '../database/database.js';
import { SETTINGS, type Settings } from '../settings.js';
import { postForLong } from '../orchestrator/internal-call.js';
import { controlLink, platformTimeoutSeconds } from './proxy-link.js';

interface PlatformCall {
  purpose: 'web_draft' | 'model_test' | 'failure_suggestion' | 'ai_review';
  trialId?: string;
  workId?: string;
  modelEntryId: string;
  projectId: string;
  request: {
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
    response_format?: { type: 'json_object' };
    max_tokens?: number;
    reasoning_effort?: string;
    tools?: z.infer<ReturnType<typeof z.json>>[];
  };
}

/** Record the cost even if the model's answer turns out to be of no use. */
@Injectable()
export class PlatformCalls {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  async callModel({ trialId, workId, purpose, modelEntryId, projectId, request }: PlatformCall) {
    await admitSpend(this.database, projectId);
    const model = await this.database.modelEntry.findUnique({ where: { id: modelEntryId } });
    if (
      !model ||
      model.state === 'retired' ||
      model.state === 'disabled' ||
      (purpose !== 'model_test' && model.state !== 'approved')
    )
      throw new BadRequestException('Choose an approved model.');
    const link = await controlLink(this.database, this.settings);
    const answer = await postForLong(
      'Model gateway',
      new URL('/platform-calls', this.settings.gatewayControlUrl).href,
      { link, model: model.name, request },
      platformTimeoutSeconds(this.settings, link) * 1000,
    ).catch(() => null);
    if (!answer) throw new BadGatewayException('The gateway did not answer.');
    const record = z.object({ call: z.json(), response: z.json() }).parse(answer);
    const call = parseTraceEvent(record.call);
    if (call.type !== 'model_call') throw new BadGatewayException('No model call record.');
    await this.database.platformModelCall.create({
      data: {
        projectId,
        modelEntryId,
        trialId: trialId ?? null,
        workId: workId ?? null,
        purpose,
        createdAt: new Date(call.time),
        modelAskedFor: call.settings_sent.model,
        realModel: call.real_model,
        inputTokens: call.input_tokens,
        cachedInputTokens: call.cached_input_tokens ?? null,
        outputTokens: call.output_tokens,
        costUsd: call.cost_usd,
        durationMs: call.duration_ms,
        rateLimitWaitMs: call.rate_limit_wait_ms,
        retries: call.retries,
        ending: call.ending,
      },
    });
    return call.ending === 'answered' ? record.response : null;
  }
}
