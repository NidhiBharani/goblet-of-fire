import { once } from 'node:events';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import { fileURLToPath } from 'node:url';
import { parseTraceEvent } from '@goblet/contracts';
import { createApp as createCannedModel } from '@goblet/canned-model/app';
import { z } from 'zod';
import { startGateway, type Gateway } from '../src/gateway.js';
import { readSettingsOrExit, type Settings } from '../src/settings.js';

/** The platform's key for the proxy link. The canned model ignores it; it must never come back. */
export const platformKey = 'platform-key-for-tests';

/** One try the model gateway made at the proxy link, as it went over the wire. */
export interface Try {
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}

export interface Answer {
  status: number;
  body: unknown;
}

const folder = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The model gateway, with the canned model where the proxy link would be. */
export class TestGateway {
  private attempts = 0;

  private constructor(
    private readonly gateway: Gateway,
    /** Every try that reached the proxy link, in order. */
    readonly tries: Try[],
    readonly cannedAddress: string,
    private readonly closeModel: () => Promise<void>,
  ) {}

  static async start(env: Record<string, string> = {}): Promise<TestGateway> {
    const model = await createCannedModel([
      folder('../../canned-model/scripts'),
      folder('scripts'),
    ]);
    await model.listen(0, '127.0.0.1');
    const tries: Try[] = [];
    const wire = await listenIn(await model.getUrl(), tries);
    const settings = readSettingsOrExit({
      CONTROL_HOST: '127.0.0.1',
      ALLOW_LIVE_MODEL_CALLS: '1', // Only the local wire server. No process environment.
      PROXY_LINK_URL: `${wire.url}/v1`,
      PROXY_LINK_KEY: platformKey,
      CANNED_MODEL_URL: `${wire.url}/v1`,
      RETRY_WAIT_SECONDS: '0.01',
      ...env,
    });
    // Never let a test key reach an external host, even if a guard regresses.
    if (settings.openAI) settings.openAI.url = wire.url + '/v1';
    const gateway = await startReachable(settings);
    return new TestGateway(gateway, tries, wire.url + '/v1', async () => {
      await wire.close();
      await model.close();
    });
  }

  async close(): Promise<void> {
    await this.gateway.close();
    await this.closeModel();
  }

  /** Calls the issuing and recording interface, as the orchestrator does. */
  async control(method: string, path: string, body?: unknown, ticket?: string): Promise<Answer> {
    const response = await fetch(`http://127.0.0.1:${String(this.gateway.controlPort)}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(ticket ? { authorization: 'Bearer ' + ticket } : {}),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text === '' ? undefined : JSON.parse(text) };
  }

  /** Calls the interface a trial container reaches. */
  async fetch(path: string, init: RequestInit = {}, host = '127.0.0.1'): Promise<Response> {
    return fetch(`http://${host}:${String(this.gateway.chatPort)}${path}`, init);
  }

  /** Issues a token for a new attempt. The test's own machine is the attempt's network. */
  async issue(terms: Record<string, unknown> = {}): Promise<Attempt> {
    this.attempts += 1;
    const id = `attempt-${String(this.attempts)}`;
    const { status, body } = await this.control('POST', '/attempts', {
      attempt: id,
      network: '127.0.0.0/8',
      settings: {
        model: 'mistral-5-nano',
        temperature: null,
        thinking_effort: null,
        max_output_tokens: null,
      },
      step_budget: 30,
      token_budget: 200_000,
      ...terms,
    });
    if (status !== 201) throw new Error(`No token was issued: ${JSON.stringify(body)}`);
    return new Attempt(this, id, body);
  }
}

export interface AskOptions {
  /** How many replies the conversation already holds, so which one of the script comes next. */
  repliesGiven?: number;
  signal?: AbortSignal;
  /** The address the call goes to, which decides the network it comes from. */
  host?: string;
}

/** The parts of a record tests count with. Every call in it has to be a trace event. */
const record = z.looseObject({
  rate_limit_wait_ms: z.number(),
  calls: z.array(
    z
      .looseObject({ duration_ms: z.number(), rate_limit_wait_ms: z.number() })
      .refine((call) => parseTraceEvent(call)),
  ),
});

type AttemptRecord = z.infer<typeof record>;

/** One attempt of a trial: what its container does, and what the orchestrator does about it. */
export class Attempt {
  readonly token: string;

  constructor(
    private readonly gateway: TestGateway,
    readonly id: string,
    issued: unknown,
  ) {
    this.token = textField(issued, 'trial_token');
  }

  /** Makes a chat call whose question follows the script. */
  async ask(
    script: string,
    body: Record<string, unknown> = {},
    { repliesGiven = 0, signal, host }: AskOptions = {},
  ): Promise<Response> {
    const question = { role: 'user', content: `What is the total? [canned-model: ${script}]` };
    const replies = Array.from({ length: repliesGiven }, () => ({
      role: 'assistant',
      content: 'An earlier reply.',
    }));
    const init: RequestInit = {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ model: 'any-model', messages: [question, ...replies], ...body }),
      signal: signal ?? null,
    };
    return this.gateway.fetch('/v1/chat/completions', init, host);
  }

  /** Makes a chat call and reads the whole answer, as a harness that waits for it does. */
  async askAndRead(script: string, repliesGiven = 0): Promise<Answer> {
    const response = await this.ask(script, {}, { repliesGiven });
    return { status: response.status, body: await response.json() };
  }

  async record(): Promise<AttemptRecord> {
    const { status, body } = await this.gateway.control('GET', `/attempts/${this.id}`);
    if (status !== 200) throw new Error(`No record of ${this.id}: ${String(status)}`);
    return record.parse(body);
  }

  async revoke(): Promise<Answer> {
    return this.gateway.control('DELETE', `/attempts/${this.id}/token`);
  }
}

/**
 * Starts the model gateway on a port where 127.0.0.1 reaches it. The chat interface listens on
 * every address, and the system may give it a port another program already holds on 127.0.0.1
 * alone. That program would then answer the test's calls in the gateway's place.
 */
async function startReachable(settings: Settings): Promise<Gateway> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const gateway = await startGateway(settings, { chat: 0, control: 0 });
    if (await answersHealth(gateway.chatPort)) return gateway;
    await gateway.close();
  }
  throw new Error('No port was found where 127.0.0.1 reaches the model gateway');
}

async function answersHealth(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/health`);
    return (await response.text()) === JSON.stringify({ status: 'ok' });
  } catch {
    return false;
  }
}

function textField(body: unknown, name: string): string {
  const value: unknown =
    typeof body === 'object' && body !== null ? Reflect.get(body, name) : undefined;
  if (typeof value !== 'string') throw new Error(`No ${name} in ${JSON.stringify(body)}`);
  return value;
}

/** Passes every call on to the canned model unchanged and notes what was sent. */
async function listenIn(
  model: string,
  tries: Try[],
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      const body = Buffer.concat(chunks);
      const { method, headers, url = '/' } = incoming;
      tries.push({
        headers,
        body: body.length === 0 ? {} : Object.fromEntries(Object.entries(parseObject(body))),
      });
      if (url === '/v1/responses') {
        const { stream } = z.object({ stream: z.boolean() }).parse(parseObject(body));
        const response = {
          id: 'resp_1',
          model: 'gpt-6-luna',
          status: 'completed',
          created_at: 1800000000,
          usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
          output: stream
            ? [{ type: 'message', content: [{ type: 'output_text', text: '42' }] }]
            : [{ type: 'function_call', call_id: 'call_1', name: 'total', arguments: '{}' }],
        };
        if (stream) {
          outgoing.writeHead(200, { 'content-type': 'text/event-stream' });
          outgoing.write(
            'data: ' + JSON.stringify({ type: 'response.output_text.delta', delta: '42' }) + '\n\n',
          );
          outgoing.end(
            'data: ' + JSON.stringify({ type: 'response.completed', response }) + '\n\n',
          );
        } else
          outgoing
            .writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify(response));
        return;
      }
      const onward = request(`${model}${url}`, { method, headers }, (reply) => {
        outgoing.writeHead(reply.statusCode ?? 500, reply.headers);
        reply.on('error', () => outgoing.destroy());
        reply.pipe(outgoing);
      });
      onward.on('error', () => outgoing.destroy());
      outgoing.on('close', () => onward.destroy());
      onward.end(body);
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No port was assigned');
  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    close: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
  };
}

function parseObject(text: Buffer): object {
  const value: unknown = JSON.parse(text.toString());
  if (typeof value !== 'object' || value === null) throw new Error('The body is not an object');
  return value;
}
