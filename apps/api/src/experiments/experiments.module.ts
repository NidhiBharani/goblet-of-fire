import { SetupsController } from './setups.controller.js';
import { ProgressController } from './progress.controller.js';
import { OptionsController } from './options.controller.js';
import { Module } from '@nestjs/common';
import { ExperimentLimitsModule } from '../experiment-limits/experiment-limits.module.js';
import { ExperimentsController } from './experiments.controller.js';
import { ExperimentControls } from './experiment-controls.js';
import { Experiments } from './experiments.js';
import { SampleSizeController } from './sample-size.controller.js';
import { SampleSizePlanner } from './sample-size-planner.js';

@Module({
  imports: [ExperimentLimitsModule],
  controllers: [
    SetupsController,
    ProgressController,
    OptionsController,
    ExperimentsController,
    SampleSizeController,
  ],
  providers: [Experiments, ExperimentControls, SampleSizePlanner],
})
export class ExperimentsModule {}
