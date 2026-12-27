import { SETTINGS, type Settings } from '../settings.js';
import { RecordedPages } from '../platform/demo.js';
import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Sse,
  type OnModuleDestroy,
  type MessageEvent,
} from '@nestjs/common';
import {
  concat,
  of,
  interval,
  exhaustMap,
  takeWhile,
  takeUntil,
  Subject,
  type Observable,
} from 'rxjs';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { unfinished, notScored } from '../trials/unfinished.js';
import { countTrials } from './experiment-trials.js';
import { noSuchExperiment } from './no-such-experiment.js';
import { planSchema, spendingCapSchema } from './plan.js';
import { estimateSchema } from './estimate.js';
import { readSpend } from './spend.js';
import type { ExperimentProgress } from './options.schema.js';

@Controller('projects/:projectId/experiments/:experimentId/progress')
export class ProgressController implements OnModuleDestroy {
  private readonly stopped = new Subject<void>();
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  onModuleDestroy() {
    this.stopped.next();
  }

  @RecordedPages()
  @Get()
  @Needs('experiment.view', projectInAddress)
  read(
    @Param('projectId') projectId: string,
    @Param('experimentId', ParseUUIDPipe) id: string,
  ): Promise<ExperimentProgress> {
    return this.db.$transaction(
      async (tx) => {
        const experiment = await tx.experiment.findUnique({
          where: { id, projectId },
          include: {
            runs: {
              orderBy: { number: 'asc' },
              select: { configVersionId: true, _count: { select: { trials: true } } },
            },
          },
        });
        if (!experiment) throw noSuchExperiment();
        const { state } = experiment;
        const plan = planSchema.parse(experiment.plan);
        const corrections = new Map<string, number>();
        const counts = await countTrials(tx, id, corrections);
        const finished = await tx.trial.groupBy({
          by: ['configVersionId'],
          where: {
            run: { experimentId: id },
            NOT: [unfinished, notScored, { state: 'cancelled' }],
          },
          _count: true,
        });
        const runs = experiment.runs.map(({ configVersionId, _count }) => ({
          configVersionId,
          label:
            plan.compared.find((c) => c.configVersionId === configVersionId)?.label ?? 'Baseline',
          total: _count.trials,
          finished:
            (finished.find((c) => c.configVersionId === configVersionId)?._count ?? 0) -
            (corrections.get(configVersionId) ?? 0),
        }));
        const total = runs.reduce((n, r) => n + r.total, 0);
        const cap = spendingCapSchema.nullable().parse(experiment.spendingCap);
        const { costUsd, tokens } = (await readSpend(tx, id)).budget(cap);
        const estimate = estimateSchema.nullable().parse(experiment.estimate);
        // The lock keeps the original estimate. Only the remaining time follows changes of pace.
        const places = Math.min(
          experiment.concurrentTrials ?? plan.execution.concurrentTrials,
          this.settings.workerLimit,
        );
        const work = estimate?.configs.reduce((seconds, config) => seconds + config.seconds, 0);
        const remainingMs =
          work !== undefined && total
            ? Math.round((1000 * work * (counts.waiting + counts.running)) / (total * places))
            : null;
        return {
          state,
          counts: { ...counts, total },
          runs,
          spendUsd: costUsd,
          spendTokens: tokens,
          cap,
          remainingMs,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  @Sse('stream')
  @Needs('experiment.view', projectInAddress)
  async follow(
    @Param('projectId') project: string,
    @Param('experimentId', ParseUUIDPipe) id: string,
  ): Promise<Observable<MessageEvent>> {
    const read = async () => ({ data: await this.read(project, id) });
    return concat(of(await read()), interval(1000).pipe(exhaustMap(read))).pipe(
      takeWhile(({ data }) => data.state !== 'completed' && data.state !== 'cancelled', true),
      takeUntil(this.stopped),
    );
  }
}
