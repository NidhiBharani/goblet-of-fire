import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { z } from 'zod';
import { Database } from '../src/database/database.js';
import { readSettingsOrExit } from '../src/settings.js';
import { createTask, type NewTaskContent } from '../src/tasks/task-content.js';
import { trialSchema, type TrialAnswer } from '../src/trials/trial.schema.js';
import { adminEmail, newPassword, usePasswordLink, versionsToRun, Visitor } from './platform.js';

const repo = resolve(import.meta.dirname, '../../..');

/** What a trial's container and network carry, so that tests can look for what is left behind. */
const PLATFORM_LABEL = 'goblet.platform';
const ATTEMPT_LABEL = 'goblet.attempt';

type State = TrialAnswer['state'];
const over: State[] = ['completed', 'timed_out', 'fault', 'graded'];

/**
 * The platform as compose.yaml starts it, with the canned model in place of the proxy link. A trial
 * needs all of it: the queue, Docker behind its proxy, the model gateway and the real harness.
 */
export class WholePlatform {
  /** No other platform on this machine has this name, nor do its images. */
  readonly name = `gof-api-${randomBytes(4).toString('hex')}`;
  private env: Record<string, string> = {};
  private readonly password = randomBytes(16).toString('hex');
  admin = new Visitor('');
  project = '';
  taskCount = 0;

  static async start(env: Record<string, string> = {}): Promise<WholePlatform> {
    const platform = new WholePlatform();
    platform.env = env;
    try {
      platform.compose('up', '--build', '--wait', '--wait-timeout', '180');
      await platform.signIn();
    } catch (error) {
      await platform.stop();
      throw error;
    }
    return platform;
  }

  private async signIn(): Promise<void> {
    this.admin = new Visitor(`http://${this.address('api', 3000)}`);
    await usePasswordLink(
      this.admin,
      this.compose('logs', '--no-log-prefix', 'migrate'),
      newPassword(),
    );
    const { body } = await this.admin.call('GET', '/api/session');
    const { projects } = z.object({ projects: z.array(z.object({ id: z.string() })) }).parse(body);
    this.project = projects[0]?.id ?? '';
  }

  /** Runs Docker Compose on this platform and returns what it printed. */
  compose(...args: string[]): string {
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
      CANNED_MODEL: '1',
      TEST_TASKS: '1',
      ...this.env,
    });
  }

  /** Starts the orchestrator again with these settings in place of any earlier ones. */
  restartOrchestrator(env: Record<string, string>): void {
    this.env = env;
    this.compose('up', '--detach', '--no-deps', '--force-recreate', 'orchestrator');
  }

  /** Where a published port of a service is. */
  address(service: string, port: number): string {
    return this.compose('port', service, String(port)).trim();
  }

  /** Makes a task no route can make yet. It returns the task's name. */
  async addTask(content: NewTaskContent): Promise<string> {
    const database = new Database(
      readSettingsOrExit({
        DATABASE_URL: `postgresql://goblet:${this.password}@${this.address('postgres', 5432)}/goblet`,
        REDIS_URL: 'redis://unused',
        GRADING_URL: 'http://unused',
        ADMIN_EMAIL: adminEmail,
      }),
    );
    const { id: createdById } = await database.account.findFirstOrThrow();
    this.taskCount += 1;
    const name = `Task ${String(this.taskCount)} of the tests`;
    await createTask(database, {
      projectId: this.project,
      createdById,
      name,
      note: 'For a test',
      content,
    });
    await database.$disconnect();
    return name;
  }

  /** Starts a trial of a task through the API and returns its id. */
  async startTrial(taskName: string): Promise<string> {
    const versions = await versionsToRun(this.admin, this.project, taskName);
    const address = `/api/projects/${this.project}/trials`;
    const { status, body } = await this.admin.call('POST', address, versions);
    if (status !== 202) throw new Error(`Not started: ${JSON.stringify(body)}`);
    return z.object({ id: z.string() }).parse(body).id;
  }

  async readTrial(id: string): Promise<TrialAnswer> {
    const address = `/api/projects/${this.project}/trials/${id}`;
    return trialSchema.parse((await this.admin.call('GET', address)).body);
  }

  async waitForTrial(
    id: string,
    until: (trial: TrialAnswer) => boolean,
    seconds = 90,
  ): Promise<TrialAnswer> {
    const deadline = Date.now() + seconds * 1000;
    for (;;) {
      const trial = await this.readTrial(id);
      if (until(trial)) return trial;
      if (Date.now() > deadline) {
        const log = this.compose('logs', '--tail', '40', 'orchestrator');
        throw new Error(`Still waiting for the trial:\n${JSON.stringify(trial)}\n${log}`);
      }
      await setTimeout(200);
    }
  }

  /** Runs a trial of a task until it is over. */
  async runTrial(taskName: string): Promise<TrialAnswer> {
    return this.waitForEnd(await this.startTrial(taskName));
  }

  async waitForEnd(id: string): Promise<TrialAnswer> {
    return this.waitForTrial(id, ({ state }) => over.includes(state));
  }

  /** The names of the trial containers and trial networks there are now. */
  leftovers(): string[] {
    const filter = ['--filter', `label=${PLATFORM_LABEL}=${this.name}`];
    return [
      ...lines(docker(['ps', '--all', ...filter, '--format', '{{.Names}}'])),
      ...lines(docker(['network', 'ls', ...filter, '--format', '{{.Name}}'])),
    ];
  }

  /** Waits until nothing of any trial is left: it is removed just after the result is saved. */
  async waitUntilClean(): Promise<void> {
    const deadline = Date.now() + 20_000;
    while (this.leftovers().length > 0) {
      if (Date.now() > deadline) throw new Error(`Left behind: ${this.leftovers().join(', ')}`);
      await setTimeout(200);
    }
  }

  /** The containers of trials that are running now. */
  trialContainers(): string[] {
    const filters = [`label=${PLATFORM_LABEL}=${this.name}`, `label=${ATTEMPT_LABEL}`];
    const args = filters.flatMap((filter) => ['--filter', filter]);
    return lines(docker(['ps', ...args, '--format', '{{.Names}}']));
  }

  async stop(): Promise<void> {
    this.compose('kill', 'orchestrator');
    const filter = ['--filter', `label=${PLATFORM_LABEL}=${this.name}`];
    const containers = lines(docker(['ps', '--all', '--quiet', ...filter]));
    if (containers.length > 0) docker(['rm', '--force', '--volumes', ...containers]);
    const networks = lines(docker(['network', 'ls', '--quiet', ...filter]));
    this.compose('down', '--volumes', '--rmi', 'local', '--timeout', '5');
    if (networks.length > 0) docker(['network', 'rm', ...networks]);
    const filters = [`*:${this.name}`, `*/*:${this.name}`].flatMap((name) => [
      '--filter',
      `reference=${name}`,
    ]);
    const images = lines(
      docker(['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}', ...filters]),
    );
    if (images.length > 0) docker(['image', 'rm', ...images]);
    return Promise.resolve();
  }
}

export function docker(args: string[], env: Record<string, string> = {}): string {
  return execFileSync('docker', args, {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 50_000_000,
  });
}

function lines(text: string): string[] {
  return text.split('\n').filter(Boolean);
}
