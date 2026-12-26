import 'reflect-metadata';
import { Module, type DynamicModule, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { HealthController } from './health.controller.js';
import { SettingsModule, type Settings } from './settings.js';
import { StatusModule } from './status/status.module.js';

@Module({})
class AppModule {
  static with(settings: Settings): DynamicModule {
    return {
      module: AppModule,
      imports: [SettingsModule.with(settings), StatusModule],
      controllers: [HealthController],
    };
  }
}

/** Builds the API without listening, so tests and the entry point start it the same way. */
export async function createApp(settings: Settings): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.with(settings));
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  return app;
}
