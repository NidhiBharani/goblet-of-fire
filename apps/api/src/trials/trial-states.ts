import { Inject, Injectable, Logger } from '@nestjs/common';
import { answerInTime } from '../answer-in-time.js';
import { Database } from '../database/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { RedisConnection } from '../redis/redis-connection.js';
import type { TrialState } from './trial.schema.js';

/** The Redis channel on which every change of a trial's state is published, for live progress. */
export const TRIAL_CHANGES = 'trial-changes';

/** The Redis channel on which it is published that a trial's trace has grown. */
export const TRACE_CHANGES = 'trace-changes';

/** An attempt can leave much behind to save. */
const SAVE_LIMIT_MS = 60_000;

/** What is published on `TRIAL_CHANGES`, as JSON. */
export interface TrialChange {
  trialId: string;
  state: TrialState;
}

/** What is published on `TRACE_CHANGES`, as JSON. */
export interface TraceChange {
  trialId: string;
}

@Injectable()
export class TrialStates {
  private readonly logger = new Logger(TrialStates.name);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
  ) {}

  /** Moves a trial on, unless something else already has, and publishes it. */
  async move(trialId: string, from: TrialState, to: TrialState): Promise<void> {
    const { count } = await this.database.trial.updateMany({
      where: { id: trialId, state: from },
      data: { state: to },
    });
    if (count > 0) await this.publish(trialId, to);
  }

  /**
   * Moves a trial on together with the changes that go with it, publishes it, and gives what
   * `change` gave. A cancel may come at any moment, and a cancelled trial stays as it is: then
   * nothing is changed, and the answer is undefined.
   *
   * With `starts` the same holds for a trial of an experiment that is not Running, so that none
   * starts once a pause has been saved.
   */
  async moveWith<T>(
    trialId: string,
    to: TrialState,
    change: (transaction: Prisma.TransactionClient) => Promise<T>,
    { starts = false } = {},
  ): Promise<T | undefined> {
    const moved = await this.database.$transaction(
      async (transaction) => {
        // A cancel locks the experiment and then its trials, so this keeps to the same order.
        if (starts && !(await mayStart(transaction, trialId))) return undefined;
        await transaction.$executeRaw`
          SELECT 1 FROM "Trial" WHERE "id" = ${trialId}::uuid FOR UPDATE`;
        const { state } = await transaction.trial.findUniqueOrThrow({
          where: { id: trialId },
          select: { state: true },
        });
        if (state === 'cancelled') return { state };
        const result = await change(transaction);
        await transaction.trial.update({ where: { id: trialId }, data: { state: to } });
        return { state: to, result };
      },
      { timeout: SAVE_LIMIT_MS },
    );
    if (moved) await this.publish(trialId, moved.state);
    return moved?.result;
  }

  /** Tells whoever is watching. The database is what counts, so a failure here stops nothing. */
  async publish(trialId: string, state: TrialState): Promise<void> {
    await this.tell(TRIAL_CHANGES, { trialId, state } satisfies TrialChange);
  }

  /** Tells whoever is watching that there is more of the trial's trace to read. */
  async publishTrace(trialId: string): Promise<void> {
    await this.tell(TRACE_CHANGES, { trialId } satisfies TraceChange);
  }

  private async tell(channel: string, change: object): Promise<void> {
    try {
      await answerInTime(this.redis.publish(channel, JSON.stringify(change)));
    } catch (error) {
      this.logger.warn(`Cannot publish on ${channel}: ${String(error)}`);
    }
  }
}

/**
 * Whether the trial is in no experiment, or in one that is Running and stays so until the end of the
 * transaction.
 */
async function mayStart(transaction: Prisma.TransactionClient, trialId: string): Promise<boolean> {
  await transaction.$executeRaw`
    SELECT 1 FROM "Experiment" WHERE "id" = (
      SELECT "experimentId" FROM "Run" JOIN "Trial" ON "Trial"."runId" = "Run"."id"
      WHERE "Trial"."id" = ${trialId}::uuid
    ) FOR SHARE`;
  const { run } = await transaction.trial.findUniqueOrThrow({
    where: { id: trialId },
    select: { run: { select: { experiment: { select: { state: true } } } } },
  });
  return run === null || run.experiment.state === 'running';
}
