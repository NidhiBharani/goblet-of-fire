import { Global, Module } from '@nestjs/common';
import { RedisConnection } from './redis-connection.js';

/** The Redis connection that everything but the taking of jobs shares. */
@Global()
@Module({ providers: [RedisConnection], exports: [RedisConnection] })
export class RedisModule {}
