import { RecordedPages } from '../platform/demo.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Sse,
  type MessageEvent,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import { platformGrants, projectGrants, CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { trialScoringSchema, type TrialScoring } from './failures.schema.js';
import { TrialProgress } from './trial-progress.js';
import {
  newTrialSchema,
  type NewTrial,
  type StartedTrial,
  type TrialAnswer,
} from './trial.schema.js';
import { Trials } from './trials.js';

@Controller('projects/:projectId/trials')
export class TrialsController {
  constructor(
    @Inject(Trials) private readonly trials: Trials,
    @Inject(TrialProgress) private readonly progress: TrialProgress,
  ) {}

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

  @RecordedPages()
  @Get(':trialId')
  @Needs('experiment.view', projectInAddress)
  async read(
    @Param('projectId') projectId: string,
    @Param('trialId') id: string,
    @Query({ schema: trialScoringSchema }) scoring: TrialScoring,
    @CurrentCaller() caller: Caller,
  ): Promise<TrialAnswer> {
    return this.trials.read(
      projectId,
      id,
      !!(platformGrants(caller)['answer.view'] ?? projectGrants(caller, projectId)['answer.view']),
      scoring,
    );
  }

  /** Server-sent events, each a `Progress`. */
  @Sse(':trialId/progress')
  @Needs('experiment.view', projectInAddress)
  async follow(
    @Param('projectId') projectId: string,
    @Param('trialId') id: string,
  ): Promise<Observable<MessageEvent>> {
    return this.progress.follow(projectId, id);
  }
}
