import { InspectionController } from './inspection.controller.js';
import { CrossCheckController } from './cross-check.controller.js';
import { FailuresController } from './failures.controller.js';
import { RubricController } from '../reviews/rubric.controller.js';
import { MemoryPilotsController } from './memory-pilots.controller.js';
import { Module } from '@nestjs/common';
import { SubscribedRedisConnection } from '../redis/redis-connection.js';
import { TrialProgress } from './trial-progress.js';
import { TrialQueue } from './trial-queue.js';
import { TrialStates } from './trial-states.js';
import { TrialsController } from './trials.controller.js';
import { Trials } from './trials.js';

@Module({
  controllers: [
    TrialsController,
    InspectionController,
    FailuresController,
    CrossCheckController,
    RubricController,
    MemoryPilotsController,
  ],
  providers: [
    Trials,
    TrialQueue,
    TrialStates,
    TrialProgress,
    // Here and not in RedisModule, since the orchestrator listens to nothing.
    SubscribedRedisConnection,
  ],
})
export class TrialsModule {}
