import { ProxyQueue } from './proxy-queue.js';
import 'reflect-metadata';
import type { Server } from 'node:http';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AttemptsController } from './attempts.controller.js';
import { Attempts } from './attempts.js';
import { ChatController } from './chat.controller.js';
import { ControlNetworkGuard } from './control-network.guard.js';
import { DiscoveryController } from './discovery.controller.js';
import { ModelCalls } from './model-calls.js';
import { PlatformCallsController } from './platform-calls.controller.js';
import { RateLimitsController } from './rate-limits.controller.js';
import { RateLimits } from './rate-limits.js';
import { SETTINGS, type Settings } from './settings.js';
import { StatusController } from './status.controller.js';

@Controller('health')
class HealthController {
  @Get()
  read(): { status: 'ok' } {
    return { status: 'ok' };
  }
}

@Module({})
class ChatModule {}

@Module({})
class ControlModule {}

export interface Gateway {
  chatPort: number;
  controlPort: number;
  close: () => Promise<void>;
}

/**
 * Starts the model gateway's two interfaces. Trial containers reach the chat interface, on every
 * network this service joins. The control interface issues tokens and gives the records, and
 * listens only on this service's address on the control network.
 */
export async function startGateway(
  settings: Settings,
  ports: { chat: number; control: number },
): Promise<Gateway> {
  const shared = [
    { provide: ProxyQueue, useValue: new ProxyQueue(settings.concurrency) },
    { provide: Attempts, useValue: new Attempts() },
    { provide: RateLimits, useValue: new RateLimits() },
    { provide: SETTINGS, useValue: settings },
  ];
  const chat = await NestFactory.create<NestExpressApplication>({
    module: ChatModule,
    controllers: [HealthController, ChatController],
    providers: [...shared, ModelCalls],
  });
  // A harness sends the whole conversation with every call, far past the usual 100 kB.
  chat.useBodyParser('json', { limit: '50mb' });
  const control = await NestFactory.create<NestExpressApplication>({
    module: ControlModule,
    controllers: [
      AttemptsController,
      RateLimitsController,
      StatusController,
      DiscoveryController,
      PlatformCallsController,
    ],
    providers: shared,
  });
  control.useBodyParser('json', { limit: '2mb' });
  control.useGlobalGuards(new ControlNetworkGuard());
  for (const app of [chat, control]) app.enableShutdownHooks();

  await control.listen(ports.control, settings.controlHost);
  await chat.listen(ports.chat);
  return {
    chatPort: portOf(chat),
    controlPort: portOf(control),
    close: async () => {
      await Promise.all([chat.close(), control.close()]);
    },
  };
}

function portOf(app: NestExpressApplication): number {
  const server: Server = app.getHttpServer();
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No port was assigned');
  return address.port;
}
