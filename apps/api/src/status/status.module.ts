import { Module } from '@nestjs/common';
import { Database } from '../database/database.js';
import { RedisConnection } from '../redis/redis-connection.js';
import { StatusController } from './status.controller.js';
import { StatusService } from './status.service.js';

@Module({
  controllers: [StatusController],
  providers: [Database, RedisConnection, StatusService],
})
export class StatusModule {}
