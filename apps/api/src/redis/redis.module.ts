import { Global, Module } from '@nestjs/common';
import { RedisConnection } from './redis-connection.js';

/** One Redis connection for the whole API. */
@Global()
@Module({ providers: [RedisConnection], exports: [RedisConnection] })
export class RedisModule {}
