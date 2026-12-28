import { Heartbeat } from './orchestrator/heartbeat.js';
import { Inspection } from './orchestrator/inspection.js';
import { PlatformCalls } from './models/platform-calls.js';
import { ChatWorker } from './orchestrator/chat-worker.js';
import 'reflect-metadata';
import { TaskWork } from './orchestrator/task-work.js';
import { Module, type DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DatabaseModule } from './database/database.module.js';
import { AttemptRunner } from './orchestrator/attempt-runner.js';
import { Dispatcher } from './orchestrator/dispatcher.js';
import { EgressProxy } from './orchestrator/egress-proxy.js';
import { ModelGateway } from './orchestrator/model-gateway.js';
import {
  ORCHESTRATOR_SETTINGS,
  readOrchestratorSettingsOrExit,
  type OrchestratorSettings,
} from './orchestrator/orchestrator-settings.js';
import { ResultsWorker } from './orchestrator/results-worker.js';
import { StatisticalCalibrator } from './orchestrator/statistical-calibrator.js';
import { TrialContainers } from './orchestrator/trial-containers.js';
import { TrialGrader } from './orchestrator/trial-grader.js';
import { TrialRunner } from './orchestrator/trial-runner.js';
import { TrialWorker } from './orchestrator/trial-worker.js';
import { BlockingRedisConnection } from './redis/redis-connection.js';
import { RedisModule } from './redis/redis.module.js';
import { readSettingsOrExit, SettingsModule, type Settings } from './settings.js';
import { TrialQueue } from './trials/trial-queue.js';
import { TrialStates } from './trials/trial-states.js';

@Module({})
class OrchestratorModule {
  static with(settings: Settings, orchestratorSettings: OrchestratorSettings): DynamicModule {
    return {
      module: OrchestratorModule,
      imports: [SettingsModule.with(settings), DatabaseModule, RedisModule],
      providers: [
        { provide: ORCHESTRATOR_SETTINGS, useValue: orchestratorSettings },
        TrialContainers,
        Heartbeat,
        ModelGateway,
        EgressProxy,
        AttemptRunner,
        TrialStates,
        Inspection,
        PlatformCalls,
        TrialGrader,
        TrialRunner,
        TrialQueue,
        // Here and not in RedisModule, since the API takes no jobs.
        BlockingRedisConnection,
        Dispatcher,
        TaskWork,
        TrialWorker,
        ChatWorker,
        ResultsWorker,
        StatisticalCalibrator,
      ],
    };
  }
}

// Stopping it is the same as losing it: the trials that run go on, and the next orchestrator takes
// them up from what the database, Docker and the model gateway hold.
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => process.exit(0));

await NestFactory.createApplicationContext(
  OrchestratorModule.with(
    readSettingsOrExit(process.env),
    readOrchestratorSettingsOrExit(process.env),
  ),
);
