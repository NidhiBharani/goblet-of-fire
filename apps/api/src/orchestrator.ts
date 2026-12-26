import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { RedisConnection } from './redis/redis-connection.js';
import { readSettingsOrExit, SettingsModule, type Settings } from './settings.js';

@Module({})
class OrchestratorModule {
  static with(settings: Settings): DynamicModule {
    return {
      module: OrchestratorModule,
      imports: [SettingsModule.with(settings)],
      providers: [RedisConnection],
    };
  }
}

// It takes no trials yet. The open Redis connection keeps it running.
const orchestrator = await NestFactory.createApplicationContext(
  OrchestratorModule.with(readSettingsOrExit(process.env)),
);
orchestrator.enableShutdownHooks();
