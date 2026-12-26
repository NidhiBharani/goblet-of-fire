import { Inject, Injectable, Logger } from '@nestjs/common';
import { answerInTime } from '../answer-in-time.js';
import { Database } from '../database/database.js';
import { RedisConnection } from '../redis/redis-connection.js';
import type { TrialState } from './trial.schema.js';

/** The Redis channel on which every change of a trial's state is published, for live progress. */
export const TRIAL_CHANGES = 'trial-changes';

/** The Redis channel on which it is published that a trial's trace has grown. */
export const TRACE_CHANGES = 'trace-changes';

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
