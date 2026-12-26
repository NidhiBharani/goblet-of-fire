import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  newTrialSchema,
  type NewTrial,
  type StartedTrial,
  type TrialAnswer,
} from './trial.schema.js';
import { Trials } from './trials.js';

@Controller('projects/:projectId/trials')
export class TrialsController {
  constructor(@Inject(Trials) private readonly trials: Trials) {}

  @Post()
  @Needs('experiment.run', projectInAddress)
  @HttpCode(202)
  async start(
    @Param('projectId') projectId: string,
    @Body({ schema: newTrialSchema }) versions: NewTrial,
    @CurrentCaller() caller: Caller,
  ): Promise<StartedTrial> {
    return this.trials.start(projectId, versions, caller.id);
  }

  @Get(':trialId')
  @Needs('experiment.view', projectInAddress)
  async read(
    @Param('projectId') projectId: string,
    @Param('trialId') id: string,
  ): Promise<TrialAnswer> {
    return this.trials.read(projectId, id);
  }
}
