import { InsightController } from './insight.controller.js';
import { ExportController } from '../reports/export.controller.js';
import { ReportController } from '../reports/report.controller.js';
import { RunsController } from '../reports/runs.controller.js';
import { CheckReply } from '../reports/check-reply.js';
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
    ExportController,
    ReportController,
    RunsController,
    InsightController,
    ExperimentsController,
    SampleSizeController,
  ],
  providers: [CheckReply, Experiments, ExperimentControls, SampleSizePlanner],
})
export class ExperimentsModule {}
