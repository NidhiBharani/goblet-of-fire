import { Module } from '@nestjs/common';
import { RedisConnection } from '../redis/redis-connection.js';
import { StatusController } from './status.controller.js';
import { StatusService } from './status.service.js';

@Module({
  controllers: [StatusController],
  providers: [RedisConnection, StatusService],
})
export class StatusModule {}
