import { Inject, Injectable, Logger } from '@nestjs/common';
import { answerInTime } from '../answer-in-time.js';
import { Database } from '../database/database.js';
import { RedisConnection } from '../redis/redis-connection.js';
import type { TrialState } from './trial.schema.js';

/** The Redis channel on which every change of a trial's state is published, for live progress. */
export const TRIAL_CHANGES = 'trial-changes';

/** What is published on it, as JSON. */
export interface TrialChange {
  trialId: string;
  state: TrialState;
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
    const change: TrialChange = { trialId, state };
    try {
      await answerInTime(this.redis.publish(TRIAL_CHANGES, JSON.stringify(change)));
    } catch (error) {
      this.logger.warn(`Cannot publish the state of a trial: ${String(error)}`);
    }
  }
}
