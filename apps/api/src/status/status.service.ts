import { Inject, Injectable, Logger } from '@nestjs/common';
import { ANSWER_LIMIT_MS, answerInTime } from '../answer-in-time.js';
import { Database } from '../database/database.js';
import { RedisConnection } from '../redis/redis-connection.js';
import { SETTINGS, type Settings } from '../settings.js';
import type { DependencyStatus, Status } from './status.schema.js';

@Injectable()
export class StatusService {
  private readonly logger = new Logger(StatusService.name);

  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(Database) private readonly database: Database,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
  ) {}

  async read(): Promise<Status> {
    const dependencies = await Promise.all([
      this.check('postgresql', () => this.database.$queryRaw`SELECT 1`),
      this.check('redis', () => this.redis.ping()),
      this.check('grading-service', () => this.askGradingService()),
    ]);
    return { dependencies };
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
