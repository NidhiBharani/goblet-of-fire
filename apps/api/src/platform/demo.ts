import { existsSync, readFileSync } from 'node:fs';
import {
  Inject,
  Injectable,
  UseInterceptors,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { of } from 'rxjs';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { Database } from '../database/database.js';
import type { Tx } from '../accounts/people.js';
import { experimentListSchema, experimentTrialsSchema } from '../experiments/experiment.schema.js';
import { resultsSchema } from '../experiments/results.schema.js';
import { trialSchema } from '../trials/trial.schema.js';
import { demoId, demoLabel } from './demo-id.js';

export const recordingPath = new URL('../../demo/recording.json', import.meta.url);
const page = z.union([z.record(z.string(), z.json()), z.array(z.record(z.string(), z.json()))]);
export const recording = z.record(z.string(), page.nullable()).superRefine((pages, ctx) => {
  const [e] = experimentListSchema.parse(pages['experiments']);
  if (!e || e.mainTasks < 10) throw new Error('The demo needs ten main tasks.');
  const path = 'experiments/' + e.id;
  const results = resultsSchema.parse(pages[path + '/results']);
  const trials = experimentTrialsSchema.parse(pages[path + '/trials']);
  const failed = trials.filter((t) => t.countsAs === 'failed');
  z.object({ state: z.literal('published') }).parse(pages[path + '/report']);
  if (
    results.state !== 'worked out' ||
    !results.countedAsFailures.comparisons.some((c) => c.verdict !== 'no_verdict') ||
    !failed.length ||
    !failed.every((t) =>
      trialSchema.parse(pages['trials/' + t.id]).attempts.some((a) => a.trace.length),
    )
  ) {
    ctx.addIssue({
      code: 'custom',
      message: 'The demo needs a verdict and failed trials with traces.',
    });
  }
});

// Pages are insert-only. A new recording has its own ids, so install it as a unit.
const edition = '4/';

// Store the public, answer-redacted snapshots separately. They never create work,
// change a project's totals or require the original model entries to exist.
export async function installDemo(tx: Tx, createdById: string) {
  if (
    !existsSync(recordingPath) ||
    (await tx.demoPage.findUnique({ where: { path: edition + 'dashboard' } }))
  )
    return;
  const pages = recording.parse(JSON.parse(readFileSync(recordingPath, 'utf8')));
  await tx.project.createMany({
    data: [{ id: demoId, name: demoLabel, createdById, demo: true }],
    skipDuplicates: true,
  });
  await tx.demoPage.createMany({
    data: Object.entries(pages).map(([path, answer]) => ({
      path: edition + path,
      answer: answer ?? Prisma.JsonNull,
    })),
  });
}
function mark(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(mark);
  if (value && typeof value === 'object') {
    const runs = 'runs' in value && Array.isArray(value.runs) ? { runs: value.runs.map(mark) } : {};
    // The recorded task versions predate ownership and came from Project tasks.
    const task = 'taskId' in value && 'versionId' in value ? { taskSetId: demoId } : {};
    // The original dashboard recorded empty agent placeholders, not deployments.
    const dashboard =
      'liveConfigs' in value && 'liveUsage' in value
        ? {
            deployments: [],
            liveUsage: {
              ...z.record(z.string(), z.unknown()).parse(value.liveUsage),
              deployments: 0,
            },
          }
        : {};
    return { ...task, ...value, ...runs, ...dashboard, demo: true, demoSource: demoLabel };
  }
  return value;
}

// Nest runs the normal route guard before this interceptor, including project permissions.
@Injectable()
class DemoPages implements NestInterceptor {
  constructor(@Inject(Database) private readonly db: Database) {}
  async intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<Request>();
    if (request.params.projectId?.toString().toLowerCase() !== demoId || request.method !== 'GET')
      return next.handle();
    const path = request.path.split('/').filter(Boolean).slice(3).join('/');
    if (!path) return next.handle();
    const saved = await this.db.demoPage.findUnique({ where: { path: edition + path } });
    return saved ? of(mark(saved.answer)) : next.handle();
  }
}

// Keep streams outside the interceptor chain. Nest otherwise subscribes and sends
// the SSE headers before the handler has finished checking the requested item.
export function RecordedPages() {
  return UseInterceptors(DemoPages);
}
