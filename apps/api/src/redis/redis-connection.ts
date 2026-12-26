import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { SETTINGS, type Settings } from '../settings.js';

@Injectable()
export class RedisConnection extends Redis implements OnApplicationShutdown {
  private readonly logger = new Logger(RedisConnection.name);

  constructor(@Inject(SETTINGS) settings: Settings) {
    // A command fails instead of waiting for ever while Redis is away; the client keeps reconnecting.
    super(settings.redisUrl, { maxRetriesPerRequest: 1 });
    this.on('error', (error) => {
      this.logger.warn(error.message);
    });
  }

  onApplicationShutdown(): void {
    this.disconnect();
  }
}
