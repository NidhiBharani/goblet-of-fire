import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import { z } from 'zod';
import { answerInTime } from '../answer-in-time.js';
import { RedisConnection } from '../redis/redis-connection.js';

/** The queue between the API and the orchestrator. */
export const TRIAL_QUEUE = 'trials';

export const trialJobSchema = z.object({ trialId: z.uuid() });
type TrialJob = z.infer<typeof trialJobSchema>;

@Injectable()
export class TrialQueue implements OnApplicationShutdown {
  private readonly queue: Queue<TrialJob>;

  constructor(@Inject(RedisConnection) redis: RedisConnection) {
    this.queue = new Queue<TrialJob>(TRIAL_QUEUE, { connection: redis });
    // The connection logs its own errors. Without a listener here they would end the process.
    this.queue.on('error', () => undefined);
  }

  /**
   * Queues a trial. Its id is the job's, so it is never queued twice. When this throws, Redis may
   * still take the job later, so whoever takes jobs must pass over a trial that does not exist.
   *
   * A job that fails, because PostgreSQL or the grading service is away, is taken again until it does not.
   */
  async add(trialId: string): Promise<void> {
    await answerInTime(
      this.queue.add(
        'trial',
        { trialId },
        {
          jobId: trialId,
          attempts: Number.MAX_SAFE_INTEGER,
          backoff: { type: 'fixed', delay: 5_000 },
          // The database keeps what became of a trial.
          removeOnComplete: true,
        },
      ),
    );
  }

  /** The connection is shared, and closes itself. */
  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
  }
}
