import { Controller, Get, Inject, Query } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SampleSizePlanner } from './sample-size-planner.js';
import { plannedSizeSchema, type PlannedSize, type SampleSize } from './sample-size.schema.js';

/** Apart from any experiment, as it answers for a plan that is not saved yet. */
@Controller('projects/:projectId/sample-size')
export class SampleSizeController {
  constructor(@Inject(SampleSizePlanner) private readonly planner: SampleSizePlanner) {}

  @Get()
  @Needs('experiment.run', projectInAddress)
  async read(@Query({ schema: plannedSizeSchema }) size: PlannedSize): Promise<SampleSize> {
    return this.planner.plan(size);
  }
}
