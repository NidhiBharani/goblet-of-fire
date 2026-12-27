import { Controller, Get, Inject } from '@nestjs/common';
import { z } from 'zod';
import { Needs } from '../access/needs.js';
import { available } from '../adapters/builds.js';
import { answerInTime } from '../answer-in-time.js';
import { Database } from '../database/database.js';
import { DeliveryWorker } from '../email/delivery.js';
import { assignment } from '../models/assignments.controller.js';
import { discover } from '../models/proxy-link.js';
import { RedisConnection } from '../redis/redis-connection.js';
import { readHarnesses } from '../setup/harness-folder.js';
import { SETTINGS, type Settings } from '../settings.js';
import { StatusService } from '../status/status.service.js';
import type { SetupAnswer, SetupItem } from './platform.schema.js';

const listed = (words: string[]) =>
  new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(words);
const jobs = { default_model: 'Default model', ai_reviewer: 'AI reviewer', judge: 'Judge' };
const reviewModes: Record<string, string> = {
  ai_and_human: 'AI + human',
  ai_only: 'AI only',
  human_only: 'human only',
  none: 'no review',
};
const unfinished: Record<string, string> = {
  block: 'an unfinished review blocks the experiment',
  warn: 'an unfinished review gives a warning',
  record: 'an unfinished review is only recorded',
};
const heartbeat = z.object({
  started: z.iso.datetime(),
  workers: z.int(),
  containers: z.boolean(),
  free: z.number().nullable(),
  total: z.number().nullable(),
});
const moment = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});
function item(key: SetupItem['key'], ok: boolean, detail: string, fixAt = '/setup'): SetupItem {
  return { key, state: ok ? 'ready' : 'action_needed', detail, fixAt: ok ? null : fixAt };
}
async function probe(key: SetupItem['key'], fixAt: string, read: () => Promise<SetupItem>) {
  try {
    return await answerInTime(read());
  } catch {
    return item(key, false, 'No answer in time. Check the connection.', fixAt);
  }
}
@Controller('setup')
export class SetupController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(DeliveryWorker) private readonly mail: DeliveryWorker,
    @Inject(StatusService) private readonly status: StatusService,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  @Get()
  @Needs('status.view')
  async read(): Promise<SetupAnswer> {
    const project = await answerInTime(
      this.db.project.findFirst({
        where: { archivedAt: null, demo: false },
        orderBy: { createdAt: 'asc' },
      }),
    ).catch(() => null);
    const root = project ? '/projects/' + project.id : '/setup';
    const [checklist, status, worker] = await Promise.all([
      Promise.all([
        probe('proxy_link', '/setup', async () => {
          const { result, models } = await discover(this.db, this.settings);
          return item(
            'proxy_link',
            result === 'ok',
            {
              ok: String(models.length) + ' models found',
              no_models: 'No models available for this key',
              wrong_address: 'Cannot reach the proxy. Check the address.',
              key_refused: 'The proxy refused the key',
            }[result],
          );
        }),
        probe('model_assignments', '/models', async () => {
          const missing: string[] = [];
          for (const job of ['default_model', 'ai_reviewer', 'judge'] as const) {
            const chosen = await assignment(this.db, job);
            if (!chosen) missing.push(jobs[job] + ' not assigned');
            else if (chosen.state !== 'approved')
              missing.push(jobs[job] + ' uses ' + chosen.name + ' (' + chosen.state + ')');
          }
          return item(
            'model_assignments',
            !missing.length,
            missing.length ? missing.join('. ') : 'Judge, AI reviewer and default model approved',
            '/models',
          );
        }),
        probe('harness_adapters', '/adapters', async () => {
          const builds = await this.db.harnessBuild.findMany({ include: { status: true } });
          const names = new Set(builds.map((b) => b.name));
          const labels = new Map(
            readHarnesses(this.settings.harnessesFolder).map(({ manifest, capabilities }) => [
              manifest.name,
              capabilities.label,
            ]),
          );
          const label = (name: string) => labels.get(name) ?? name;
          const failed = [...names].filter(
            (name) => !builds.some((b) => b.name === name && available(b.status)),
          );
          return item(
            'harness_adapters',
            !!names.size && !failed.length,
            !names.size
              ? 'No harness build is installed'
              : failed.length
                ? 'No installed build passed the test kit: ' + listed(failed.map(label))
                : 'Test kit passed: ' + listed([...names].map(label)),
            '/adapters',
          );
        }),
        probe('email', '/setup', async () => {
          const server = await this.mail.server();
          const result = await this.mail.send('', '', '', true);
          return item(
            'email',
            result.success && server.id !== 0,
            !result.success
              ? 'Cannot connect or authenticate. Check mail settings.'
              : server.id
                ? 'Mail server accepted the connection'
                : 'Test inbox in use. Configure a mail server.',
          );
        }),
        probe('people', root + '/people', async () => {
          const n = await this.db.account.count({
            where: {
              deactivatedAt: null,
              emailConfirmedAt: { not: null },
              OR: [{ admin: true }, { roles: { some: {} } }],
            },
          });
          return item(
            'people',
            n > 1,
            n > 1
              ? String(n) + ' active accounts'
              : '1 account. Invite another person for human review',
            root + '/people',
          );
        }),
        Promise.resolve({
          key: 'task_review',
          state: project
            ? project.startingMode === 'ai_and_human' && project.incompleteReview === 'block'
              ? 'default'
              : 'ready'
            : 'action_needed',
          detail: project
            ? project.name +
              ': ' +
              (reviewModes[project.startingMode] ?? project.startingMode) +
              ', ' +
              (unfinished[project.incompleteReview] ?? project.incompleteReview)
            : 'Create a project to set the review policy',
          fixAt: project ? root + '/settings' : '/setup',
        } satisfies SetupItem),
      ]),
      this.status.read(),
      answerInTime(this.redis.get('orchestrator:status'))
        .then((value) => heartbeat.parse(JSON.parse(value ?? 'null')))
        .catch(() => null),
    ]);
    const services = status.dependencies.map((d) =>
      item(
        d.name === 'postgresql' ? 'database' : d.name === 'redis' ? 'queue' : 'grading_service',
        d.reachable,
        d.name + (d.reachable ? ' is reachable.' : ' did not answer. Check the service.'),
      ),
    );
    const free = worker?.free;
    const gb = (n: number) => (n / 1e9).toFixed(1) + ' GB';
    services.push(
      item(
        'workers',
        !!worker,
        worker ? String(worker.workers) + ' trials at once' : 'No recent sign of the orchestrator',
      ),
      item(
        'containers',
        !!worker?.containers,
        worker?.containers ? 'Docker answered' : 'The orchestrator did not reach Docker',
      ),
      item(
        'storage',
        !!free,
        free == null
          ? 'Orchestrator did not report free disk'
          : gb(free) + ' free of ' + gb(worker?.total ?? 0),
      ),
      item(
        'last_restart',
        !!worker,
        worker
          ? 'Orchestrator started ' + moment.format(new Date(worker.started)) + ' UTC'
          : 'The orchestrator did not report when it started',
      ),
    );
    return { checklist, services };
  }
}
