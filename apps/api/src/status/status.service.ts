import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { ANSWER_LIMIT_MS, answerInTime } from '../answer-in-time.js';
import { Database } from '../database/database.js';
import { RedisConnection } from '../redis/redis-connection.js';
import { SETTINGS, type Settings } from '../settings.js';
import { statusSchema, type DependencyStatus, type Status } from './status.schema.js';

/** What the model gateway says of itself (apps/gateway/README.md). */
const gatewayStatus = z.object({ proxy_link: statusSchema.shape.proxyLink.unwrap() });

@Injectable()
export class StatusService {
  private readonly logger = new Logger(StatusService.name);

  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(Database) private readonly database: Database,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
  ) {}

  async read(): Promise<Status> {
    const { gradingUrl } = this.settings;
    const [proxyLink, ...dependencies] = await Promise.all([
      this.readProxyLink(),
      this.check('postgresql', () => this.database.$queryRaw`SELECT 1`),
      this.check('redis', () => this.redis.ping()),
      this.check('grading-service', () => this.ask('/health', gradingUrl)),
    ]);
    return { dependencies, proxyLink };
  }

  private async check(
    name: DependencyStatus['name'],
    ask: () => Promise<unknown>,
  ): Promise<DependencyStatus> {
    const reachable = await this.answerOf(name, async () => {
      await ask();
      return true;
    });
    return { name, reachable: reachable ?? false };
  }

  private async readProxyLink(): Promise<Status['proxyLink']> {
    const answer = await this.answerOf('model-gateway', async () => {
      const response = await this.ask('/status', this.settings.gatewayControlUrl);
      const status = gatewayStatus.parse(await response.json());
      const saved = await this.database.proxyLink.findUnique({
        where: { id: 1 },
        select: { address: true },
      });
      return saved?.address ? { proxy_link: 'set' as const } : status;
    });
    return answer?.proxy_link ?? null;
  }

  /** What a service answers, or nothing when it does not answer in time. */
  private async answerOf<T>(name: string, ask: () => Promise<T>): Promise<T | undefined> {
    try {
      return await answerInTime(ask());
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`${name} is not reachable: ${reason}`);
      return undefined;
    }
  }

  private async ask(path: string, service: string): Promise<Response> {
    const response = await fetch(new URL(path, service), {
      signal: AbortSignal.timeout(ANSWER_LIMIT_MS),
    });
    if (!response.ok) throw new Error(`it answered ${String(response.status)}`);
    return response;
  }
}
