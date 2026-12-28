import { ServerResponse } from 'node:http';
import { Body, Controller, Headers, Inject, Param, Post, Res } from '@nestjs/common';
import { z } from 'zod';
import { sendError, sendPart, sendStream, sendWhole, type Completion } from './completion.js';
import { chatRequest, readConversation, textOf } from './conversation.js';
import { RateLimits } from './rate-limits.js';
import { DEFAULT_SCRIPT, type Fault, type Reply, type Script } from './scripts.js';

export const SCRIPTS = Symbol('SCRIPTS');

@Controller()
export class ChatController {
  private readonly repeated = new Map<string, number>();
  private readonly rateLimits = new RateLimits();

  constructor(@Inject(SCRIPTS) private readonly scripts: Map<string, Script>) {}

  @Post(['v1/chat/completions', 'sessions/:session/v1/chat/completions'])
  answer(
    @Body() body: unknown,
    @Param('session') sessionInAddress: string | undefined,
    @Headers('x-session-id') sessionInHeader: string | undefined,
    @Res() response: ServerResponse,
  ): void {
    const request = chatRequest.safeParse(body);
    if (!request.success) {
      refuse(response, 'invalid_request', z.prettifyError(request.error));
      return;
    }
    const { model, messages, stream, stream_options } = request.data;

    const { script: name, repliesGiven } = readConversation(messages);
    const firstUser = textOf(messages.find((m) => m.role === 'user')?.content);
    const match =
      name === DEFAULT_SCRIPT
        ? [...this.scripts.values()].find((s) =>
            s.when_user_contains?.some((text) => firstUser.includes(text)),
          )
        : undefined;
    const script = match ?? this.scripts.get(name);
    if (!script) {
      refuse(response, 'unknown_script', `The canned model has no script named "${name}".`);
      return;
    }
    if (request.data.tools?.some((tool) => script.forbidden_tools?.includes(tool.function.name))) {
      refuse(response, 'unexpected_tool', 'An excluded tool was offered.');
      return;
    }
    const condition = script.when_system_contains;
    const matches =
      condition &&
      messages.some((m) => m.role === 'system' && textOf(m.content).includes(condition.text));
    const { replies, repeat_last, cycle_identical, forbidden_text } = matches
      ? condition.then
      : (script.by_model.get(model) ?? script);
    const key = JSON.stringify([model, messages]);
    if (forbidden_text?.some((text) => key.includes(text))) {
      refuse(response, 'unexpected_text', 'The judge received excluded text.');
      return;
    }
    const position = cycle_identical
      ? (this.repeated.get(key) ?? 0) % replies.length
      : repliesGiven;
    if (cycle_identical) this.repeated.set(key, position + 1);
    const reply = replies[position] ?? (repeat_last && replies.at(-1));
    if (!reply) {
      const count = String(replies.length);
      refuse(response, 'script_ended', `All ${count} replies of "${name}" have been given.`);
      return;
    }

    if ('fault' in reply) {
      fail(response, reply.fault, model);
      return;
    }
    if ('error' in reply) {
      const { status, ...error } = reply.error;
      sendError(response, status, error);
      return;
    }
    const seconds = reply.rate_limited_for_seconds;
    if (seconds) {
      const session = sessionInAddress ?? sessionInHeader;
      if (!session) {
        // Without a name, a call that tries again cannot be told from another session's first.
        refuse(response, 'session_required', `"${name}" has a rate limit: name the session.`);
        return;
      }
      const wait = this.rateLimits.secondsLeft(session, name, repliesGiven, seconds);
      if (wait > 0) {
        sendError(response, 429, rateLimited, { 'retry-after': String(Math.ceil(wait)) });
        return;
      }
    }

    const completion = complete(model, reply, repliesGiven);
    if (completion.content?.includes('{{reply}}')) {
      const user = messages.find((m) => m.role === 'user');
      const input = z.object({ reply: z.string() }).parse(JSON.parse(textOf(user?.content)));
      completion.content = completion.content.replaceAll('"{{reply}}"', () =>
        JSON.stringify(input.reply),
      );
    }
    if (stream) sendStream(response, completion, stream_options?.include_usage ?? false);
    else sendWhole(response, completion);
  }
}

const rateLimited = {
  message: 'Rate limit reached for requests. Please try again later.',
  type: 'rate_limit_error',
  param: null,
  code: 'rate_limit_exceeded',
};

function fail(response: ServerResponse, fault: Fault, model: string): void {
  switch (fault) {
    case 'unreachable':
      // The connection drops with no answer, as it does when nothing is there.
      response.destroy();
      return;
    case 'silent':
      // The connection stays open, and nothing is ever said on it.
      return;
    case 'cut_off':
      sendPart(response, model);
      return;
    case 'bad_key':
      sendError(response, 401, {
        message: 'litellm.AuthenticationError: Incorrect API key provided.',
        type: 'invalid_request_error',
        param: null,
        code: '401',
      });
      return;
    case 'context_limit':
      sendError(response, 400, {
        message:
          "This model's maximum context length is 128000 tokens. However, your messages resulted " +
          'in 140000 tokens. Please reduce the length of the messages.',
        type: 'invalid_request_error',
        param: 'messages',
        code: 'context_length_exceeded',
      });
      return;
    case 'against_rules':
      // LiteLLM names the kind of error in the message; its code is only the status.
      sendError(response, 400, {
        message:
          'litellm.ContentPolicyViolationError: Your request was rejected by the safety system.',
        type: 'invalid_request_error',
        param: null,
        code: '400',
      });
  }
}

/** A mistake in a test: no real model says this, so it is never one of the scripted replies. */
function refuse(response: ServerResponse, code: string, message: string): void {
  sendError(response, 400, { message, type: 'invalid_request_error', param: null, code });
}

function complete(
  model: string,
  reply: Exclude<Reply, { fault: string } | { error: object }>,
  position: number,
): Completion {
  const { usage, reasoning, real_model: realModel, cost_usd: costUsd } = reply;
  const shared = { model, usage, reasoning, realModel, costUsd };
  if ('refusal' in reply) {
    // LiteLLM, which the proxy link runs, gives every provider's refusal this finish reason.
    const content = reply.refusal;
    return { ...shared, content, toolCalls: [], finishReason: 'content_filter' };
  }
  if (!('tool_calls' in reply)) {
    return { ...shared, content: reply.text, toolCalls: [], finishReason: 'stop' };
  }
  const toolCalls = reply.tool_calls.map((call, index) => ({
    // Unique in the conversation, and the same when the same call is made again.
    id: `call_${String(position)}_${String(index)}`,
    type: 'function' as const,
    function: { name: call.name, arguments: JSON.stringify(call.arguments) },
  }));
  return { ...shared, content: reply.text ?? null, toolCalls, finishReason: 'tool_calls' };
}
