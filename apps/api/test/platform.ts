import { measure } from './test-clock.js';
import { readHarnesses } from '../src/setup/harness-folder.js';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { expect, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { readSettingsOrExit, type Settings } from '../src/settings.js';
import { setUp } from '../src/setup/set-up.js';
import { startPostgres, startRedis, type RunningService } from './services.js';

/** Made for one test run, so no password is ever committed. */
export function newPassword(): string {
  return randomBytes(12).toString('hex');
}

export interface Answer {
  status: number;
  body: unknown;
}

/** Names a request and what came back, so that a failed check explains itself. */
function described(method: string, path: string, { body }: Answer): string {
  return `${method} ${path} answered ${JSON.stringify(body)}`;
}

/** One person's browser: it keeps the session cookie the API gives it. */
export class Visitor {
  cookie = '';
  /** What the last answer set, with its attributes. */
  setCookie = '';

  constructor(
    private readonly origin: string,
    /** The network address Caddy would report for this visitor. */
    private readonly address = '192.0.2.1',
  ) {}

  async upload(path: string, body: FormData): Promise<Answer> {
    const response = await fetch(this.origin + path, {
      method: 'POST',
      headers: { cookie: this.cookie, 'x-forwarded-for': this.address },
      body,
    });
    return { status: response.status, body: await response.json() };
  }

  private async send(method: string, path: string, body?: unknown): Promise<Response> {
    return fetch(`${this.origin}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': this.address,
        cookie: this.cookie,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  /** An answer that is a stream has no body here, and is not read further. `follow` reads one. */
  async call(method: string, path: string, body?: unknown): Promise<Answer> {
    const response = await this.send(method, path, body);
    const [setCookie] = response.headers.getSetCookie();
    if (setCookie !== undefined) {
      this.setCookie = setCookie;
      this.cookie = setCookie.split(';')[0] ?? '';
    }
    const contentType = response.headers.get('content-type');
    if (contentType?.startsWith('text/event-stream')) {
      await response.body?.cancel();
      return { status: response.status, body: undefined };
    }
    if (contentType?.includes('spreadsheetml.sheet'))
      return { status: response.status, body: await response.arrayBuffer() };
    const text = await response.text();
    if (contentType?.startsWith('text/csv')) return { status: response.status, body: text };
    return { status: response.status, body: text === '' ? undefined : JSON.parse(text) };
  }

  /** Makes a request that must get this status, and returns the body of the answer. */
  async ok(status: number, method: string, path: string, body?: unknown): Promise<unknown> {
    const answer = await this.call(method, path, body);
    expect(answer.status, described(method, path, answer)).toBe(status);
    return answer.body;
  }

  /** Makes a request that must succeed, and returns the body of the answer. */
  async read(method: string, path: string, body?: unknown): Promise<unknown> {
    const answer = await this.call(method, path, body);
    expect(answer.status, described(method, path, answer)).toBeLessThan(300);
    return answer.body;
  }

  /** Each server-sent event of a stream, with its type as a browser gives it, until the API ends it. */
  async *follow(path: string): AsyncGenerator<{ type: string; data: unknown }, undefined> {
    const { status, body } = await this.send('GET', path);
    if (status !== 200 || !body) throw new Error(`No stream: status ${String(status)}`);
    let pending = '';
    for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
      const events = (pending + chunk).split('\n\n');
      pending = events.pop() ?? '';
      for (const event of events) {
        const data = /^data: (.*)$/m.exec(event)?.[1];
        const type = /^event: (.*)$/m.exec(event)?.[1] ?? 'message';
        if (data !== undefined) yield { type, data: JSON.parse(data) };
      }
    }
  }

  async signIn(email: string, password: string): Promise<Answer> {
    return measure('signIn', () => this.call('POST', '/api/session', { email, password }));
  }
}

export const adminEmail = 'mara@shop.example';

/** Where this repo keeps its harnesses. */
export const harnessesFolder = resolve(import.meta.dirname, '../../../eval/harnesses');

export function runPrisma(databaseUrl: string, ...args: string[]): void {
  execFileSync('node_modules/.bin/prisma', args, {
    cwd: resolve(import.meta.dirname, '..'),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });
}

/** A platform with its own empty PostgreSQL and Redis. */
export class Platform {
  private constructor(
    private readonly postgres: RunningService,
    private readonly redis: RunningService,
    private readonly env: Record<string, string>,
  ) {}

  static async start(env: Record<string, string> = {}): Promise<Platform> {
    return measure('start', async () => {
      const [postgres, redis] = await Promise.all([startPostgres(), startRedis()]);
      runPrisma(postgres.url, 'migrate', 'deploy');
      return new Platform(postgres, redis, {
        DATABASE_URL: postgres.url,
        REDIS_URL: redis.url,
        GRADING_URL: 'http://127.0.0.1:1',
        GATEWAY_CONTROL_URL: 'http://127.0.0.1:1',
        ADMIN_EMAIL: adminEmail,
        HARNESSES_FOLDER: harnessesFolder,
        ...env,
      });
    });
  }

  settings(env: Record<string, string> = {}): Settings {
    return readSettingsOrExit({ ...this.env, ...env });
  }

  /** Runs setup, as every start of the platform does, and returns what it wrote to the setup log. */
  async setUp(
    options: { samples?: boolean; newLink?: boolean; env?: Record<string, string> } = {},
  ): Promise<string> {
    return measure('start', async () => {
      const log: string[] = [];
      await setUp(this.settings(options.env), {
        singleTaskFixture: !options.samples,
        newLink: options.newLink ?? false,
        write: (line) => log.push(line),
      });
      return log.join('\n');
    });
  }

  async startApi(
    options: { env?: Record<string, string>; controllers?: Type[] } = {},
  ): Promise<{ app: NestExpressApplication; origin: string }> {
    return measure('start', async () => {
      const app = await createApp(this.settings(options.env), options.controllers);
      await app.listen(0, '127.0.0.1');
      return { app, origin: await app.getUrl() };
    });
  }

  async stop(): Promise<void> {
    await Promise.all([this.postgres.stop(), this.redis.stop()]);
  }
}

/** The one-time link's token, as the setup log shows it. */
export function linkToken(setupLog: string): string | undefined {
  return /http:\/\/localhost:8080\/start\/([\w-]+)/.exec(setupLog)?.[1];
}

/** Uses a one-time link to set a password and leaves the visitor signed in. */
export async function usePasswordLink(
  visitor: Visitor,
  setupLog: string,
  password: string,
): Promise<Answer> {
  return measure('signIn', () =>
    visitor.call('POST', '/api/password-link/use', { token: linkToken(setupLog), password }),
  );
}

/** The id of the project that setup makes, which is the first a visitor sees. */
export async function sampleProject(visitor: Visitor): Promise<string> {
  const { body } = await visitor.call('GET', '/api/session');
  const { projects } = z.object({ projects: z.array(z.object({ id: z.string() })) }).parse(body);
  return projects[0]?.id ?? '';
}

export type StartedApi = Awaited<ReturnType<typeof startApi>>;

/**
 * The API on a platform of its own, set up and with the admin signed in. There is no orchestrator,
 * so a trial that is started stays as the start left it.
 */
export async function startApi(
  env: Record<string, string> = {},
  setup: { samples?: boolean } = {},
) {
  const platform = await Platform.start(env);
  const { app, origin } = await platform.startApi();
  const admin = new Visitor(origin);
  const adminPassword = newPassword();
  await usePasswordLink(admin, await platform.setUp(setup), adminPassword);
  return {
    platform,
    app,
    origin,
    admin,
    adminPassword,
    /** The project that setup makes. */
    projectId: await sampleProject(admin),
    /** One of the test accounts, which need TEST_ACCOUNTS_PASSWORD: `signIn('reviewer')`. */
    async signIn(account: string): Promise<Visitor> {
      const visitor = new Visitor(origin);
      const password = env['TEST_ACCOUNTS_PASSWORD'] ?? '';
      const { status } = await visitor.signIn(`${account}@test.example`, password);
      expect(status, `${account} signs in`).toBe(204);
      return visitor;
    },
    async stop(): Promise<void> {
      await app.close();
      await platform.stop();
    },
  };
}

const versionsSchema = z.array(z.object({ versionId: z.string(), name: z.string() }));

/** What each config of the tests runs: a model config and a harness config that setup makes. */
const testConfigs = {
  'House config': ['House model', 'House harness'],
  'Second model': ['Second model', 'House harness'],
  'Second build': ['House model', 'Second build'],
  'Second model and build': ['Second model', 'Second build'],
  'Fewer steps': ['House model', 'Fewer steps'],
  'Script tools': ['House model', 'Script tools'],
  'Script comparison': ['Second model', 'Script tools'],
} as const;
type NamedPair = readonly [model: string, harness: string];
/** One of the configs of the tests, or the pair with these names. */
export type TestConfig = keyof typeof testConfigs | NamedPair;

function pairOf(config: TestConfig): NamedPair {
  return typeof config === 'string' ? testConfigs[config] : config;
}

/** The name that the platform gives the config of a run. */
export function runConfigName(config: TestConfig): string {
  return pairOf(config)
    .map((name) => name + ' v1')
    .join(' / ');
}

export async function savedPair(
  visitor: Visitor,
  root: string,
  model = 'House model',
  harness = 'House harness',
) {
  const versionId = async (kind: string, name: string) => {
    const items = versionsSchema.parse(
      (await visitor.call('GET', root + '/' + kind + '-configs')).body,
    );
    const pin = items.find((v) => v.name === name);
    if (!pin) throw new Error('Missing ' + name);
    return pin.versionId;
  };
  return {
    modelConfigVersionId: await versionId('model', model),
    harnessConfigVersionId: await versionId('harness', harness),
  };
}

export function testPair(visitor: Visitor, root: string, config: TestConfig) {
  return savedPair(visitor, root, ...pairOf(config));
}

/** The config and the task version with these names: the seeded ones, unless named. */
export async function versionsToRun(
  visitor: Visitor,
  projectId: string,
  taskName = 'Order total',
  config: TestConfig = 'House config',
) {
  const root = '/api/projects/' + projectId;
  const tasks = versionsSchema.parse((await visitor.call('GET', root + '/tasks')).body);
  const task = tasks.find(({ name }) => name === taskName);
  if (!task) throw new Error(`The project has no task "${taskName}"`);
  return { ...(await testPair(visitor, root, config)), taskVersionId: task.versionId };
}

const HOUR_MS = 3_600_000;

/** Moves the clock of the API and of setup, which run in this process. */
export function hoursLater(hours: number): void {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + hours * HOUR_MS });
}

export function scriptHarness() {
  const folder = readHarnesses(harnessesFolder).find(
    (h) => Array.isArray(h.testTasks) && h.testTasks.length,
  );
  if (!folder) throw new Error('No adapter supplied scripted tasks.');
  return folder;
}
