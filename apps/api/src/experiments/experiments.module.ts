import { Module } from '@nestjs/common';
import { ExperimentLimitsModule } from '../experiment-limits/experiment-limits.module.js';
import { ExperimentsController } from './experiments.controller.js';
import { Experiments } from './experiments.js';
import { SampleSizeController } from './sample-size.controller.js';
import { SampleSizePlanner } from './sample-size-planner.js';

@Module({
  imports: [ExperimentLimitsModule],
  controllers: [ExperimentsController, SampleSizeController],
  providers: [Experiments, SampleSizePlanner],
})
export class ExperimentsModule {}
