import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ControlNetworkGuard } from './control-network.guard.js';
import { Destinations } from './destinations.js';
import { createProxy } from './proxy.js';
import { HealthController, RulesController } from './rules.controller.js';
import { Rules } from './rules.js';
import { readSettingsOrExit } from './settings.js';

const PROXY_PORT = 3128;
const CONTROL_PORT = 3001;

@Module({})
class ControlModule {}

// Trials reach the proxy, on every network this service joins. The control interface sets the rules
// and gives the records, and listens only on this service's address on the egress control network.
const settings = readSettingsOrExit(process.env);
const rules = new Rules();

const control = await NestFactory.create({
  module: ControlModule,
  controllers: [HealthController, RulesController],
  providers: [{ provide: Rules, useValue: rules }],
});
control.useGlobalGuards(new ControlNetworkGuard());
await control.listen(CONTROL_PORT, settings.controlHost);
createProxy(rules, new Destinations(settings)).listen(PROXY_PORT, '0.0.0.0');

// Nothing here outlives the process, and an open tunnel would hold up its end.
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => process.exit(0));
