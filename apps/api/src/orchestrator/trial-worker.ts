import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Worker } from 'bullmq';
import { Database } from '../database/database.js';
import { BlockingRedisConnection } from '../redis/redis-connection.js';
import { TRIAL_QUEUE, TrialQueue, trialJobSchema } from '../trials/trial-queue.js';
import { handedOver } from '../trials/unfinished.js';
import { Dispatcher } from './dispatcher.js';
import { ORCHESTRATOR_SETTINGS, type OrchestratorSettings } from './orchestrator-settings.js';
import { TrialRunner } from './trial-runner.js';

/** How long after an orchestrator dies its trials are given out again, about. */
const LOCK_MS = 10_000;

/** Takes trials from the queue, so many at a time. */
@Injectable()
export class TrialWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(TrialWorker.name);

  constructor(
    @Inject(BlockingRedisConnection) private readonly redis: BlockingRedisConnection,
    @Inject(ORCHESTRATOR_SETTINGS) private readonly orchestrator: OrchestratorSettings,
    @Inject(Database) private readonly database: Database,
    @Inject(TrialQueue) private readonly queue: TrialQueue,
    @Inject(TrialRunner) private readonly runner: TrialRunner,
    @Inject(Dispatcher) private readonly dispatcher: Dispatcher,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.runner.removeLeftovers();
    await this.queueUnfinished();
    const worker = new Worker<unknown>(
      TRIAL_QUEUE,
      async ({ id, data }) => {
        const job = trialJobSchema.safeParse(data);
        if (job.success) await this.runner.run(job.data.trialId);
        // Trying it again would not mend it.
        else this.logger.error(`Job ${id ?? ''} names no trial, and is passed over`);
      },
      {
        connection: this.redis,
        concurrency: this.orchestrator.concurrentTrials,
        lockDuration: LOCK_MS,
        stalledInterval: LOCK_MS / 2,
        // Being given out again is how a trial outlives an orchestrator, however often.
        maxStalledCount: Number.MAX_SAFE_INTEGER,
      },
    );
    worker.on('error', (error) => {
      this.logger.warn(error.message);
    });
    worker.on('completed', ({ data }) => {
      const job = trialJobSchema.safeParse(data);
      if (job.success) void this.dispatcher.freePlace(job.data.trialId);
    });
    worker.on('failed', (job, error) => {
      this.logger.error(`Trial ${job?.id ?? ''} is tried again soon: ${error.message}`);
    });
    this.dispatcher.start();
  }

  /** A trial already on the queue keeps its place. This is for a queue that lost some. */
  private async queueUnfinished(): Promise<void> {
    const unfinished = await this.database.trial.findMany({
      where: handedOver,
      select: { id: true },
      // All trials of an experiment were made at the same moment.
      orderBy: [{ createdAt: 'asc' }, { place: 'asc' }],
    });
    for (const { id } of unfinished) await this.queue.add(id);
  }
}
