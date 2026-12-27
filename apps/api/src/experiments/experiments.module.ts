import { Module } from '@nestjs/common';
import { ExperimentLimitsModule } from '../experiment-limits/experiment-limits.module.js';
import { ExperimentsController } from './experiments.controller.js';
import { Experiments } from './experiments.js';

@Module({
  imports: [ExperimentLimitsModule],
  controllers: [ExperimentsController],
  providers: [Experiments],
})
export class ExperimentsModule {}
