import { Module } from '@nestjs/common';
import { ExperimentLimitsController } from './experiment-limits.controller.js';
import { ExperimentLimitsStore } from './experiment-limits.js';

@Module({
  controllers: [ExperimentLimitsController],
  providers: [ExperimentLimitsStore],
  exports: [ExperimentLimitsStore],
})
export class ExperimentLimitsModule {}
