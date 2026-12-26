import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Database } from '../database/database.js';
import { RedisConnection } from '../redis/redis-connection.js';
import { SETTINGS, type Settings } from '../settings.js';

export interface DependencyStatus {
  name: 'postgresql' | 'redis' | 'grading-service';
  reachable: boolean;
}

const ANSWER_LIMIT_MS = 2_000;

@Injectable()
export class StatusService {
  private readonly logger = new Logger(StatusService.name);

  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(Database) private readonly database: Database,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
  ) {}

  async dependencies(): Promise<DependencyStatus[]> {
    return Promise.all([
      this.check('postgresql', () => this.database.$queryRaw`SELECT 1`),
      this.check('redis', () => this.redis.ping()),
      this.check('grading-service', () => this.askGradingService()),
    ]);
  }

  private async check(
    name: DependencyStatus['name'],
    ask: () => Promise<unknown>,
  ): Promise<DependencyStatus> {
    try {
      await answerInTime(ask());
      return { name, reachable: true };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`${name} is not reachable: ${reason}`);
      return { name, reachable: false };
    }
  }

  private async askGradingService(): Promise<void> {
    const response = await fetch(new URL('/health', this.settings.gradingUrl), {
      signal: AbortSignal.timeout(ANSWER_LIMIT_MS),
    });
    if (!response.ok) throw new Error(`it answered ${String(response.status)}`);
  }
}

/** A dependency that accepts a connection and then says nothing is not reachable either. */
async function answerInTime(answer: Promise<unknown>): Promise<void> {
  const limit = new AbortController();
  try {
    await Promise.race([
      answer,
      setTimeout(ANSWER_LIMIT_MS, undefined, { signal: limit.signal }).then(() => {
        throw new Error(`no answer in ${String(ANSWER_LIMIT_MS)} ms`);
      }),
    ]);
  } finally {
    limit.abort();
  }
}
