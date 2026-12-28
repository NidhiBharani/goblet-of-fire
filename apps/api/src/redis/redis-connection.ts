import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { SETTINGS, type Settings } from '../settings.js';

/** A connection that logs its own errors and closes itself with the application. */
abstract class OwnedRedis extends Redis implements OnApplicationShutdown {
  constructor(name: string, url: string, maxRetriesPerRequest: number | null) {
    super(url, { maxRetriesPerRequest });
    const logger = new Logger(name);
    this.on('error', (error) => {
      logger.warn(error.message);
    });
  }

  onApplicationShutdown(): void {
    this.disconnect();
  }
}

@Injectable()
export class RedisConnection extends OwnedRedis {
  constructor(@Inject(SETTINGS) settings: Settings) {
    // A command fails instead of waiting for ever while Redis is away; the client keeps reconnecting.
    super(RedisConnection.name, settings.redisUrl, 1);
  }
}

/** For taking jobs from a queue. That waits without end, so its commands must too. */
@Injectable()
export class BlockingRedisConnection extends OwnedRedis {
  constructor(@Inject(SETTINGS) settings: Settings) {
    super(BlockingRedisConnection.name, settings.redisUrl, null);
  }
}

/** For being told what is published. A connection that listens can do nothing else. */
@Injectable()
export class SubscribedRedisConnection extends OwnedRedis {
  constructor(@Inject(SETTINGS) settings: Settings) {
    super(SubscribedRedisConnection.name, settings.redisUrl, null);
  }
}
