import { isDeepStrictEqual } from 'node:util';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type MessageEvent,
} from '@nestjs/common';
import {
  catchError,
  concatMap,
  EMPTY,
  filter,
  interval,
  merge,
  of,
  scan,
  Subject,
  takeUntil,
  takeWhile,
  throttleTime,
  type Observable,
} from 'rxjs';
import { z } from 'zod';
import { SubscribedRedisConnection } from '../redis/redis-connection.js';
import { TRACE_CHANGES, TRIAL_CHANGES } from './trial-states.js';
import type { Progress } from './trial.schema.js';
import { Trials } from './trials.js';

/** A trial that prints much is not looked at more often than this. */
const LOOK_AT_MOST_EVERY_MS = 250;

/** How often a trial is looked at when nothing is published, in case Redis lost something. */
const LOOK_AT_LEAST_EVERY_MS = 5_000;

/**
 * Follows trials for the screens that show them. Redis only says when to look: what is sent always
 * comes from the database, so nothing is missed for good when a message, or Redis itself, is lost.
 */
@Injectable()
export class TrialProgress implements OnModuleDestroy {
  private readonly logger = new Logger(TrialProgress.name);
  /** The ids of trials, as they change. */
  private readonly changes = new Subject<string>();
  private readonly stopped = new Subject<void>();

  constructor(
    @Inject(Trials) private readonly trials: Trials,
    @Inject(SubscribedRedisConnection) redis: SubscribedRedisConnection,
  ) {
    redis.on('message', (_, message) => {
      const trialId = readTrialId(message);
      if (trialId !== undefined) this.changes.next(trialId);
    });
    // It waits for Redis when that is away. It fails only when the connection closes for good.
    redis.subscribe(TRIAL_CHANGES, TRACE_CHANGES).catch(() => undefined);
  }

  /**
   * Where the trial is now, and again each time that has changed, until it has its result or is cancelled. Throws
   * when the project has no such trial.
   *
   * A message says only that something has changed, never what the trial says. A screen reads that
   * from the trial's own route, which checks again who is asking. Between messages come events of
   * the type `unchanged`, so that a stream that has gone silent is known to be broken.
   */
  async follow(projectId: string, trialId: string): Promise<Observable<MessageEvent>> {
    await this.trials.readProgress(projectId, trialId);
    const looks = merge(
      of(trialId),
      this.changes.pipe(filter((id) => id === trialId)),
      interval(LOOK_AT_LEAST_EVERY_MS),
    ).pipe(throttleTime(LOOK_AT_MOST_EVERY_MS, undefined, { leading: true, trailing: true }));
    return looks.pipe(
      concatMap(() => this.trials.readProgress(projectId, trialId)),
      takeWhile(({ state, result }) => result === null && state !== 'cancelled', true),
      scan<Progress, MessageEvent>(
        (before, data) => ({
          type: isDeepStrictEqual(before.data, data) ? 'unchanged' : 'message',
          data,
        }),
        { data: '' },
      ),
      // The stream ends, and whoever watches connects again.
      catchError((error: unknown) => {
        this.logger.warn(`Cannot follow a trial: ${String(error)}`);
        return EMPTY;
      }),
      takeUntil(this.stopped),
    );
  }

  /** An open stream would keep the API from closing. */
  onModuleDestroy(): void {
    this.stopped.next();
  }
}

/** What is published on either channel is JSON with the trial's id in it. */
function readTrialId(message: string): string | undefined {
  try {
    return z.object({ trialId: z.string() }).parse(JSON.parse(message)).trialId;
  } catch {
    return undefined;
  }
}
