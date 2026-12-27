import 'reflect-metadata';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ChatController, SCRIPTS } from './chat.controller.js';
import { loadScripts } from './scripts.js';

@Controller('health')
class HealthController {
  @Get()
  read(): { status: 'ok' } {
    return { status: 'ok' };
  }
}

@Controller('v1/models')
class ModelsController {
  /** A reachability check never spends a scripted reply. */
  @Get()
  list() {
    return { object: 'list', data: [] };
  }
}

@Module({})
class AppModule {}

/**
 * Builds the canned model without listening, so tests and the entry point start it the same way.
 * It throws when a script in one of the folders is not valid.
 */
export async function createApp(scriptFolders: string[]): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>({
    module: AppModule,
    controllers: [HealthController, ModelsController, ChatController],
    providers: [{ provide: SCRIPTS, useValue: loadScripts(scriptFolders) }],
  });
  // A harness sends the whole conversation with every call, far past the usual 100 kB.
  app.useBodyParser('json', { limit: '50mb' });
  app.enableShutdownHooks();
  return app;
}
