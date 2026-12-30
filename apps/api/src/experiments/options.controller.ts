import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentCaller, platformGrants, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import { recordSettingChange } from '../platform/activity.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { checkBaseline, readDefaults, storedDefaults } from './defaults.js';
import { followUp } from './follow-up.js';
import { buildMatrix } from './matrix.js';
import { matrixRequestSchema, type MatrixRequest } from './matrix.schema.js';
import {
  followUpSchema,
  setBudgetSchema,
  setDefaultsSchema,
  type FollowUp,
  type SetBudget,
  type SetDefaults,
} from './options.schema.js';
import { emptyPlan } from './plan.js';
import { budget, setBudget } from './project-budget.js';
import { SampleSizePlanner } from './sample-size-planner.js';

@Controller('projects/:projectId')
export class OptionsController {
  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(SampleSizePlanner) private readonly planner: SampleSizePlanner,
    @Inject(Database) private readonly db: Database,
    @Inject(ExperimentLimitsStore) private readonly limits: ExperimentLimitsStore,
  ) {}

  @Post('experiments/:experimentId/matrix/preview')
  @Needs(['experiment.run', 'experiment.view', 'config.view'], projectInAddress)
  previewMatrix(
    @Param('projectId') project: string,
    @Param('experimentId', ParseUUIDPipe) id: string,
    @Body({ schema: matrixRequestSchema }) request: MatrixRequest,
    @CurrentCaller() caller: Caller,
  ) {
    return this.db.$transaction(
      async (db) =>
        buildMatrix(db, project, id, request, await this.limits.read(db), caller, false),
      { timeout: 60000 },
    );
  }

  @Post('experiments/:experimentId/matrix')
  @Needs(['experiment.run', 'experiment.view', 'config.view'], projectInAddress)
  applyMatrix(
    @Param('projectId') project: string,
    @Param('experimentId', ParseUUIDPipe) id: string,
    @Body({ schema: matrixRequestSchema }) request: MatrixRequest,
    @CurrentCaller() caller: Caller,
  ) {
    return this.db.$transaction(
      async (db) => buildMatrix(db, project, id, request, await this.limits.read(db), caller, true),
      { timeout: 60000 },
    );
  }

  @Get('budget')
  @Needs('experiment.view', projectInAddress)
  readBudget(@Param('projectId') project: string) {
    return budget(this.db, project);
  }

  @Put('budget')
  @Needs('budget.manage')
  saveBudget(
    @Param('projectId', ParseUUIDPipe) project: string,
    @Body({ schema: setBudgetSchema }) input: SetBudget,
    @CurrentCaller() caller: Caller,
  ) {
    return this.db.$transaction((tx) => setBudget(tx, project, caller.id, input.amountUsd));
  }
  @Post('experiments/:experimentId/follow-up')
  @Needs(['experiment.run', 'experiment.view', 'config.view'], projectInAddress)
  followUp(
    @Param('projectId') project: string,
    @Param('experimentId', ParseUUIDPipe) id: string,
    @Body({ schema: followUpSchema }) input: FollowUp,
    @CurrentCaller() caller: Caller,
  ) {
    return followUp(this.db, this.planner, project, id, caller.id, input);
  }
  @Get('defaults')
  @Needs('project.view', projectInAddress)
  async defaults(@Param('projectId') projectId: string) {
    return readDefaults(this.db, projectId, await this.limits.read(), {
      ...emptyPlan.execution,
      ...this.settings.defaultTrialTerms,
    });
  }
  @Put('defaults')
  @Needs('project.manage')
  async saveDefaults(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body({ schema: setDefaultsSchema }) input: SetDefaults,
    @CurrentCaller() caller: Caller,
  ) {
    const { reviewMode, ...plan } = input;
    await this.db.$transaction(async (tx) => {
      const before = await storedDefaults(tx, projectId);
      if (before.reviewMode !== reviewMode && !platformGrants(caller)['policy.edit'])
        throw new ForbiddenException();
      await checkBaseline(tx, projectId, plan);
      await recordSettingChange(tx, caller.id, 'Project defaults', projectId);
      await tx.project.update({
        where: { id: projectId },
        data: { startingMode: reviewMode, experimentDefaults: toJson(plan) },
      });
    });
    return this.defaults(projectId);
  }
}
