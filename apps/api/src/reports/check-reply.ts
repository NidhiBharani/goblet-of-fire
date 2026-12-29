import { Queue, QueueEvents } from 'bullmq';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { z } from 'zod';
import { BlockingRedisConnection, RedisConnection } from '../redis/redis-connection.js';
import { trialResultSchema } from '../trials/trial.schema.js';

export const checkJob = z.object({
  kind: z.literal('check-reply'),
  id: z.guid(),
  versionId: z.guid(),
  score: z.int(),
});
@Injectable()
export class CheckReply implements OnApplicationShutdown {
  private readonly queue: Queue<z.infer<typeof checkJob>, unknown>;
  private events?: QueueEvents;
  constructor(
    @Inject(RedisConnection) redis: RedisConnection,
    @Inject(BlockingRedisConnection) private readonly blocking: BlockingRedisConnection,
  ) {
    this.queue = new Queue('task-work', { connection: redis });
    this.queue.on('error', () => undefined);
  }
  async grade(id: string, versionId: string, score: number) {
    if (!this.events) {
      this.events = new QueueEvents('task-work', { connection: this.blocking });
      this.events.on('error', () => undefined);
    }
    const job = await this.queue.add(
      'check-reply',
      { kind: 'check-reply', id, versionId, score },
      { removeOnComplete: { age: 300 }, removeOnFail: true },
    );
    try {
      return trialResultSchema
        .or(z.enum(['rerun', 'rescore']))
        .parse(await job.waitUntilFinished(this.events, 300000));
    } finally {
      await job.remove().catch(() => undefined);
    }
  }
  async onApplicationShutdown() {
    await this.events?.close();
    await this.queue.close();
  }
}
