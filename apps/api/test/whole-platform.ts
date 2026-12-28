import { reusablePlatform } from '../../../tools/platform.js';
import { execFile } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import { z } from 'zod';
import { Database } from '../src/database/database.js';
import {
  limitsInForceSchema,
  type ExperimentLimits,
} from '../src/experiment-limits/experiment-limits.schema.js';
import { readSettingsOrExit } from '../src/settings.js';
import { createTask, type NewTaskContent } from '../src/tasks/task-content.js';
import { taskVersionSchema } from '../src/tasks/task.schema.js';
import { trialSchema, type TrialAnswer } from '../src/trials/trial.schema.js';
import { adminEmail, newPassword, usePasswordLink, versionsToRun, Visitor } from './platform.js';

// Harness folders outside the pnpm workspace use the API project's Vitest instance.
export { expect, test } from 'vitest';

const repo = resolve(import.meta.dirname, '../../..');

/** What a trial's container and network carry, so that tests can look for what is left behind. */
const PLATFORM_LABEL = 'goblet.platform';
const ATTEMPT_LABEL = 'goblet.attempt';

export interface FollowedTrial {
  /** What the stream has sent until now. */
  events: { type: string; data: unknown; at: number }[];
  /** Resolves when the API ends the stream. */
  ended: Promise<void>;
}

/**
 * The platform as compose.yaml starts it, with the canned model in place of the proxy link. A trial
 * needs all of it: the queue, Docker behind its proxy, the model gateway and the real harness.
 */
export class WholePlatform {
  /** No other platform on this machine has this name, nor do its images. */
  readonly name: string;
  private env: Record<string, string> = {};
  private changedEnv: Record<string, string> = {};
  private readonly standInNetwork: string;
  private readonly password: string;
  private readonly testAccountsPassword: string;
  private readonly scope =
    process.env['GOF_REUSE'] === 'part' ? process.env['GOF_PLATFORM_SCOPE'] : '';
  private readonly reuse = !!this.scope || process.env['GOF_REUSE'] === '1';

  private constructor(env: Record<string, string>) {
    const stack = this.scope
      ? reusablePlatform('up', env, this.scope)
      : this.reuse
        ? reusablePlatform('reset', env)
        : undefined;
    this.name = stack?.COMPOSE_PROJECT_NAME ?? `gof-api-${randomBytes(4).toString('hex')}`;
    this.password = stack?.POSTGRES_PASSWORD ?? newPassword();
    this.testAccountsPassword = stack?.TEST_ACCOUNTS_PASSWORD ?? newPassword();
    this.standInNetwork = stack?.STAND_IN_NETWORK ?? pickStandInNetwork();
    this.env = env;
  }
  admin = new Visitor('');
  /** Someone whose only role is Engineer, in the same project. */
  engineer = new Visitor('');
  project = '';
  taskCount = 0;

  static async start(env: Record<string, string> = {}): Promise<WholePlatform> {
    const platform = new WholePlatform(env);
    try {
      if (!platform.reuse) {
        await measure('build', () => platform.compose('build'));
        await measure('start', () => platform.compose('up', '--wait', '--wait-timeout', '180'));
      }
      await measure('sign in', () => platform.signIn());
    } catch (error) {
      await platform.stop();
      throw error;
    }
    return platform;
  }

  async decisionMaker() {
    const visitor = await this.newVisitor();
    await visitor.signIn('decision-maker@test.example', this.testAccountsPassword);
    return visitor;
  }

  async author() {
    const visitor = await this.newVisitor();
    await visitor.signIn('author@test.example', this.testAccountsPassword);
    return visitor;
  }

  async reviewer() {
    const visitor = await this.newVisitor();
    await visitor.signIn('reviewer@test.example', this.testAccountsPassword);
    return visitor;
  }
  async chatEvidence(agentId: string) {
    return this.useDatabase(async (db) => ({
      trials: await db.trial.count(),
      calls: await db.chatModelCall.findMany({
        where: { reply: { agentId } },
        select: { purpose: true },
      }),
      keys: await db.apiKey.findMany({ where: { agentId }, select: { hash: true } }),
    }));
  }
  private async newVisitor(cookie = ''): Promise<Visitor> {
    const visitor = new Visitor(`http://${await this.address('api', 3000)}`);
    visitor.cookie = cookie;
    return visitor;
  }

  private async signIn(): Promise<void> {
    this.admin = await this.newVisitor();
    this.engineer = await this.newVisitor();
    await usePasswordLink(
      this.admin,
      await this.compose('logs', '--no-log-prefix', 'migrate'),
      newPassword(),
    );
    const { body } = await this.admin.call('GET', '/api/session');
    const { projects } = z.object({ projects: z.array(z.object({ id: z.string() })) }).parse(body);
    this.project = projects[0]?.id ?? '';
    await this.engineer.signIn('engineer@test.example', this.testAccountsPassword);
  }

  /** Runs Docker Compose on this platform and returns what it printed. */
  async compose(...args: string[]): Promise<string> {
    const files = ['--file', 'compose.yaml', '--file', 'apps/api/test/compose.yaml'];
    return docker(['compose', ...files, ...args], {
      COMPOSE_PROJECT_NAME: this.name,
      IMAGE_TAG: this.name,
      // A developer's own .env must not change what is tested.
      COMPOSE_DISABLE_ENV_FILE: '1',
      POSTGRES_PASSWORD: this.password,
      ADMIN_EMAIL: adminEmail,
      PUBLIC_URL: 'http://localhost:8080',
      WEB_PORT: '0',
      INBOX_PORT: '0',
      CANNED_MODEL: '1',
      PROXY_LINK_KEY: '',
      PROXY_LINK_URL: '',
      TEST_TASKS: '1',
      TEST_ACCOUNTS_PASSWORD: this.testAccountsPassword,
      STAND_IN_NETWORK: this.standInNetwork,
      ...this.env,
      ...this.changedEnv,
    });
  }

  /** Starts the API and the orchestrator again with these settings in place of any earlier ones. */
  async restart(env: Record<string, string>): Promise<void> {
    await this.restartServices(env, 'api', 'orchestrator');
  }

  /** The same for the API alone, which gives a trial its terms. */
  async restartApi(env: Record<string, string>): Promise<void> {
    await this.restartServices(env, 'api');
  }

  private async restartServices(env: Record<string, string>, ...services: string[]) {
    this.changedEnv = env;
    const again = ['--no-deps', '--force-recreate', '--wait', '--wait-timeout', '60'];
    await this.compose('up', ...again, ...services);
    await this.connectAgain();
  }

  /** Stops every service and removes its container. The volumes stay, and so do trials' containers. */
  async stopStack(): Promise<void> {
    await this.compose('down');
  }

  /** Starts every service, as `docker compose up` does on a machine that had the platform before. */
  async startStack(...options: string[]): Promise<void> {
    await this.compose('up', ...options, '--wait', '--wait-timeout', '180');
    await this.connectAgain();
  }

  /** Docker has picked another port. The sessions are still the same. */
  private async connectAgain(): Promise<void> {
    this.admin = await this.newVisitor(this.admin.cookie);
    this.engineer = await this.newVisitor(this.engineer.cookie);
  }

  /** Makes a trial like one from before trials had terms, which no route can make any more. */
  async removeTerms(trialId: string): Promise<void> {
    await this.runSql(`UPDATE "Trial" SET "terms" = NULL WHERE "id" = '${trialId}'`);
  }

  /**
   * Has PostgreSQL keep the events of every trace last to first on its disk, where it finds them in
   * that order. It changes no row.
   */
  async turnStoredTracesAround(): Promise<void> {
    await this.runSql(`
      CREATE INDEX "last_first" ON "TraceEvent" ("position" DESC);
      CLUSTER "TraceEvent" USING "last_first";
      DROP INDEX "last_first";`);
  }

  private async runSql(sql: string): Promise<void> {
    const psql = ['psql', '--username', 'goblet', '--set', 'ON_ERROR_STOP=1', '--command', sql];
    await this.compose('exec', '-T', 'postgres', ...psql);
  }

  /** Where a published port of a service is. */
  async address(service: string, port: number): Promise<string> {
    return (await this.compose('port', service, String(port))).trim();
  }

  /** For what no route can do or show. */
  private async useDatabase<T>(use: (database: Database) => Promise<T>): Promise<T> {
    const database = new Database(
      readSettingsOrExit({
        DATABASE_URL: `postgresql://goblet:${this.password}@${await this.address('postgres', 5432)}/goblet`,
        REDIS_URL: 'redis://unused',
        GRADING_URL: 'http://unused',
        GATEWAY_CONTROL_URL: 'http://unused',
        ADMIN_EMAIL: adminEmail,
      }),
    );
    try {
      return await use(database);
    } finally {
      await database.$disconnect();
    }
  }

  /** Makes a task no route can make yet. It returns the task's name. */
  async addTask(content: NewTaskContent): Promise<string> {
    this.taskCount += 1;
    const name = `Task ${String(this.taskCount)} of the tests`;
    await this.useDatabase(async (database) => {
      const { id: createdById } = await database.account.findFirstOrThrow();
      const { id: agentId } = await database.agent.findFirstOrThrow({
        where: { projectId: this.project },
      });
      await createTask(database, {
        projectId: this.project,
        agentId,
        tags: { focus: 'Platform tests', measures: 'control' },
        createdById,
        name,
        note: 'For a test',
        content,
      });
    });
    return name;
  }

  /**
   * Reads a completed trial, and has its grade saved half way: after the read has found the trial and
   * before it comes to the attempts. `letItBeGraded` lets the grading service answer. The order comes
   * from locks on the database, and nothing is written:
   *
   * 1. A share lock lets the grader read the attempt and blocks its update.
   *    The grader now takes the trial row lock before it writes the attempt.
   * 2. A lock on the table of attempts is asked for. It waits for the orchestrator.
   * 3. The read finds the trial, and at the attempts it waits behind the second lock.
   *
   * Releasing the share lock saves the grade, then gives and ends the second lock, and then the read goes on.
   */
  async readTrialWhileGraded(id: string, letItBeGraded: () => Promise<void>): Promise<TrialAnswer> {
    const api = await this.addressInside(`${this.name}-api-1`);
    return this.useDatabase(async (database) => {
      const { lock, read } = await database.$transaction(
        async (transaction) => {
          await transaction.$queryRaw`
            LOCK TABLE "Attempt" IN SHARE MODE`;
          await letItBeGraded();
          await waitForRow(
            'The orchestrator never came to the last step of saving the grade',
            () => transaction.$queryRaw`
              SELECT 1 FROM pg_locks AS held
              WHERE held."relation" = '"Attempt"'::regclass AND held."mode" = 'RowExclusiveLock'
                AND NOT held."granted"`,
          );
          const lock = database.$transaction(
            async (other) => other.$executeRaw`LOCK TABLE "Attempt" IN ACCESS EXCLUSIVE MODE`,
            { timeout: 60_000 },
          );
          // A failure of either is for whoever waits for it below.
          lock.catch(() => undefined);
          await waitForRow(
            'The table of attempts was never about to be locked',
            () => transaction.$queryRaw`
              SELECT 1 FROM pg_locks
              WHERE "relation" = '"Attempt"'::regclass AND "mode" = 'AccessExclusiveLock'
                AND NOT "granted"`,
          );
          const read = this.readTrial(id);
          read.catch(() => undefined);
          // The orchestrator reads attempts too, so this looks for the API by its address.
          await waitForRow(
            'The read never came to the attempts',
            () => transaction.$queryRaw`
              SELECT 1 FROM pg_locks JOIN pg_stat_activity USING ("pid")
              WHERE "relation" = '"Attempt"'::regclass AND NOT "granted"
                AND "client_addr" = ${api}::inet`,
          );
          return { lock, read };
        },
        { timeout: 60_000 },
      );
      await lock;
      return read;
    });
  }

  /** The rows of a trial's model calls, in order, each with the number of its attempt. */
  async readModelCallRows(trialId: string) {
    const rows = await this.useDatabase(async (database) =>
      database.modelCall.findMany({
        where: { attempt: { trialId } },
        include: { attempt: { select: { number: true } } },
        omit: { attemptId: true },
        orderBy: [{ attempt: { number: 'asc' } }, { position: 'asc' }],
      }),
    );
    return rows.map(({ attempt, costUsd, ...row }) => ({
      attempt: attempt.number,
      ...row,
      costUsd: costUsd?.toNumber() ?? null,
    }));
  }

  /**
   * Fills the table of model calls from the traces, as its migration does. Only that statement runs
   * again: later migrations have added to the tables and types that the rest of it makes.
   */
  async migrateModelCallsAgain(): Promise<void> {
    const file = '../prisma/migrations/20261227110000_model_calls/migration.sql';
    const migration = await readFile(resolve(import.meta.dirname, file), 'utf8');
    const fill = migration.slice(migration.indexOf('INSERT INTO "ModelCall"'));
    await this.useDatabase(async (database) =>
      database.$transaction([
        database.$executeRaw`TRUNCATE "ModelCall"`,
        database.$executeRawUnsafe(fill),
      ]),
    );
  }

  /** Puts experiment limits in force that differ from those now only in what is given. */
  async setLimits(changes: Partial<ExperimentLimits>): Promise<void> {
    const address = '/api/experiment-limits';
    const { limits } = limitsInForceSchema.parse((await this.admin.call('GET', address)).body);
    const { status, body } = await this.admin.call('POST', address, { ...limits, ...changes });
    if (status !== 201) throw new Error(`Not saved: ${JSON.stringify(body)}`);
  }

  async readTask(name: string) {
    const { taskVersionId } = await versionsToRun(this.admin, this.project, name);
    const address = `/api/projects/${this.project}/task-versions/${taskVersionId}`;
    return taskVersionSchema.parse((await this.admin.call('GET', address)).body);
  }

  /** Starts a trial of a task through the API and returns its id. */
  async startTrial(taskName: string, configName = 'Script tools'): Promise<string> {
    const versions = await versionsToRun(this.admin, this.project, taskName, configName);
    const address = `/api/projects/${this.project}/trials`;
    const { status, body } = await this.admin.call('POST', address, versions);
    if (status !== 202) throw new Error(`Not started: ${JSON.stringify(body)}`);
    return z.object({ id: z.string() }).parse(body).id;
  }

  async readTrial(id: string, visitor = this.admin): Promise<TrialAnswer> {
    const address = `/api/projects/${this.project}/trials/${id}`;
    return trialSchema.parse((await visitor.call('GET', address)).body);
  }

  /** Follows a trial's progress, and keeps each event with the time it came. */
  followTrial(id: string): FollowedTrial {
    const events: FollowedTrial['events'] = [];
    const address = `/api/projects/${this.project}/trials/${id}/progress`;
    const ended = (async () => {
      for await (const event of this.admin.follow(address)) {
        events.push({ ...event, at: Date.now() });
      }
    })();
    return { events, ended };
  }

  async waitForTrial(
    id: string,
    until: (trial: TrialAnswer) => boolean,
    seconds = 90,
  ): Promise<TrialAnswer> {
    return measure('trial wait', async () => {
      const deadline = Date.now() + seconds * 1000;
      for (;;) {
        const trial = await this.readTrial(id);
        if (until(trial)) return trial;
        if (Date.now() > deadline) {
          const log = await this.compose('logs', '--tail', '40', 'orchestrator');
          throw new Error(`Still waiting for the trial:\n${JSON.stringify(trial)}\n${log}`);
        }
        await setTimeout(200);
      }
    });
  }

  /** Runs a trial of a task until it has its result. */
  async runTrial(taskName: string, configName?: string): Promise<TrialAnswer> {
    return this.waitForEnd(await this.startTrial(taskName, configName));
  }

  async waitForEnd(id: string): Promise<TrialAnswer> {
    return this.waitForTrial(id, ({ result }) => result !== null);
  }

  /** What there is of any trial now: containers, networks, gateway tokens and egress proxy rules. */
  async leftovers(): Promise<string[]> {
    const filter = ['--filter', `label=${PLATFORM_LABEL}=${this.name}`];
    return [
      ...lines(await docker(['ps', '--all', ...filter, '--format', '{{.Names}}'])),
      ...lines(await docker(['network', 'ls', ...filter, '--format', '{{.Name}}'])),
      ...(await this.tokensAndRules()),
    ];
  }

  /** Each attempt that still has a token or a rule. Only the orchestrator reaches both services. */
  private async tokensAndRules(): Promise<string[]> {
    const psql = ['psql', '--username', 'goblet', '--tuples-only', '--no-align', '--command'];
    const attempts = lines(
      await this.compose(
        'exec',
        '-T',
        'postgres',
        ...psql,
        'SELECT "id" FROM "Attempt" UNION ALL SELECT "id" FROM "Chat"',
      ),
    );
    const found = await this.runIn(
      'orchestrator',
      `const { GATEWAY_CONTROL_URL, EGRESS_CONTROL_URL } = process.env;
      (async () => {
        for (const id of ${JSON.stringify(attempts)}) {
          const token = await fetch(GATEWAY_CONTROL_URL + '/attempts/' + id);
          if (token.status !== 404) console.log('token of ' + id);
          const rule = await fetch(EGRESS_CONTROL_URL + '/rules/' + id + '/requests');
          if (rule.status !== 404) console.log('rule of ' + id);
        }
      })();`,
    );
    return lines(found);
  }

  /** Waits until nothing of any trial is left: it is removed just after the result is saved. */
  async waitUntilClean(): Promise<void> {
    const deadline = Date.now() + 20_000;
    for (;;) {
      const left = await this.leftovers();
      if (left.length === 0) return;
      if (Date.now() > deadline) throw new Error(`Left behind: ${left.join(', ')}`);
      await setTimeout(200);
    }
  }

  /** The address of a service on a fixed network, or of a trial's container on its own. */
  async addressInside(container: string, network = 'control'): Promise<string> {
    const fixed = await this.addressOn(container, `${this.name}_${network}`);
    return fixed || this.addressOn(container, container);
  }

  /** A container's address on a network, or nothing when it is not on it. */
  async addressOn(container: string, network: string): Promise<string> {
    const format = '{{json .NetworkSettings.Networks}}';
    const networks = z
      .record(z.string(), z.object({ IPAddress: z.string() }))
      .parse(JSON.parse(await docker(['inspect', '--format', format, container])));
    return networks[network]?.IPAddress ?? '';
  }

  /** Runs JavaScript in a service's container, and returns what it printed. */
  async runIn(service: string, script: string): Promise<string> {
    return (await this.compose('exec', '-T', service, 'node', '--eval', script)).trim();
  }

  /** The containers of trials that are running now. */
  async trialContainers(): Promise<string[]> {
    const filters = [`label=${PLATFORM_LABEL}=${this.name}`, `label=${ATTEMPT_LABEL}`];
    const args = filters.flatMap((filter) => ['--filter', filter]);
    return lines(await docker(['ps', ...args, '--format', '{{.Names}}']));
  }

  async stop(): Promise<void> {
    if (this.reuse) return;
    await this.compose('kill', 'orchestrator');
    const filter = ['--filter', `label=${PLATFORM_LABEL}=${this.name}`];
    const containers = lines(await docker(['ps', '--all', '--quiet', ...filter]));
    if (containers.length > 0) await docker(['rm', '--force', '--volumes', ...containers]);
    const networks = lines(await docker(['network', 'ls', '--quiet', ...filter]));
    await this.compose('down', '--volumes', '--rmi', 'local', '--timeout', '5');
    if (networks.length > 0) await docker(['network', 'rm', ...networks]);
    await this.removeRunnerImages();
  }

  /** Removes every image that was built for this platform. Its services must be stopped. */
  async removeImages(): Promise<void> {
    await this.compose('down', '--rmi', 'local');
    await this.removeRunnerImages();
  }

  /** `down --rmi local` leaves them, as they belong to no service. */
  private async removeRunnerImages(): Promise<void> {
    const images = await this.runnerImages();
    if (images.length > 0) await docker(['image', 'rm', ...images]);
  }

  private async runnerImages(): Promise<string[]> {
    const filters = [`*:${this.name}`, `*/*:${this.name}`].flatMap((name) => [
      '--filter',
      `reference=${name}`,
    ]);
    return lines(await docker(['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}', ...filters]));
  }
}

/**
 * Where the stand-in sites of one test run are: 16 addresses in 198.18.0.0/15, which is kept for
 * tests and is no part of the internet. Runs on one machine need networks that do not overlap. The last 256 are for
 * addresses with nothing at them.
 */
function pickStandInNetwork(): string {
  const offset = randomInt(2 ** 13 - 16) * 16;
  return `198.${String(18 + (offset >> 16))}.${String((offset >> 8) & 255)}.${String(offset & 255)}/28`;
}

/** Asks the database again and again until it gives a row. */
async function waitForRow(otherwise: string, ask: () => Promise<unknown>): Promise<void> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const rows = await ask();
    if (Array.isArray(rows) && rows.length > 0) return;
    if (Date.now() > deadline) throw new Error(otherwise);
    await setTimeout(20);
  }
}

/** Not in a blocking way: the connections a test holds open would go stale unnoticed. */
export async function docker(args: string[], env: Record<string, string> = {}): Promise<string> {
  const { stdout } = await promisify(execFile)('docker', args, {
    cwd: repo,
    env: { ...process.env, ...env },
    maxBuffer: 50_000_000,
  });
  return stdout;
}

/** A command that ends once something answers there. */
export function waitToConnect(host: string, port: string): string {
  return `until (exec 3<>/dev/tcp/${host}/${port}) 2>/dev/null; do sleep 0.2; done`;
}

function lines(text: string): string[] {
  return text.split('\n').filter(Boolean);
}

async function measure<T>(label: string, run: () => Promise<T>) {
  const start = performance.now();
  try {
    return await run();
  } finally {
    if (process.env['GOF_TIMES'])
      console.log(label + ' (ms)', Math.round(performance.now() - start));
  }
}
