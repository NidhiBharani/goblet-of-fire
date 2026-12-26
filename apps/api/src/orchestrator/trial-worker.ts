import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Database } from '../database/database.js';
import { SETTINGS, type Settings } from '../settings.js';
import { TRIAL_QUEUE, TrialQueue, type TrialJob } from '../trials/trial-queue.js';
import { ORCHESTRATOR_SETTINGS, type OrchestratorSettings } from './orchestrator-settings.js';
import { TrialRunner } from './trial-runner.js';

/** How long after an orchestrator dies its trials are given out again, about. */
const LOCK_MS = 10_000;

/** Takes trials from the queue, so many at a time. */
@Injectable()
export class TrialWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(TrialWorker.name);

  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(ORCHESTRATOR_SETTINGS) private readonly orchestrator: OrchestratorSettings,
    @Inject(Database) private readonly database: Database,
    @Inject(TrialQueue) private readonly queue: TrialQueue,
    @Inject(TrialRunner) private readonly runner: TrialRunner,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.runner.removeLeftovers();
    await this.queueUnfinished();
    const worker = new Worker<TrialJob>(
      TRIAL_QUEUE,
      async ({ data }) => {
        await this.runner.run(data.trialId);
      },
      {
        // It waits for jobs without end, so its connection must too.
        connection: new Redis(this.settings.redisUrl, { maxRetriesPerRequest: null }),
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
    worker.on('failed', (job, error) => {
      this.logger.error(`Trial ${job?.data.trialId ?? ''} is tried again soon: ${error.message}`);
    });
  }

  /** A trial already on the queue keeps its place. This is for a queue that lost some. */
  private async queueUnfinished(): Promise<void> {
    const unfinished = await this.database.trial.findMany({
      where: { state: { in: ['planned', 'queued', 'running'] } },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    for (const { id } of unfinished) await this.queue.add(id);
  }
}
