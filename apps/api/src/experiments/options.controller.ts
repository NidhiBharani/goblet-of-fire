import { recordActivity } from '../platform/activity.js';
import { readDefaults, storedDefaults } from './defaults.js';
import { setDefaultsSchema, type SetDefaults } from './options.schema.js';
import { SETTINGS, type Settings } from '../settings.js';
import { emptyPlan } from './plan.js';
import { platformGrants } from '../access/caller.js';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { toJson } from '../database/to-json.js';
import { followUp } from './follow-up.js';
import { SampleSizePlanner } from './sample-size-planner.js';
import { followUpSchema, type FollowUp } from './options.schema.js';
import { Get, Put } from '@nestjs/common';
import { budget, setBudget } from './project-budget.js';
import { setBudgetSchema, type SetBudget } from './options.schema.js';
import { Body, Controller, Inject, Param, Post, ParseUUIDPipe } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { buildMatrix } from './matrix.js';
import { matrixRequestSchema, type MatrixRequest } from './matrix.schema.js';
import { buildGrid } from './grid.js';
import { gridSchema, type Grid } from './options.schema.js';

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

  @Post('experiments/:experimentId/grid/preview')
  @Needs(['experiment.run', 'config.edit', 'experiment.view', 'config.view'], projectInAddress)
  preview(
    @Param('projectId') project: string,
    @Param('experimentId', ParseUUIDPipe) id: string,
    @Body({ schema: gridSchema }) grid: Grid,
    @CurrentCaller() caller: Caller,
  ) {
    return this.db.$transaction(
      async (db) => buildGrid(db, project, id, grid, await this.limits.read(db), caller, false),
      { timeout: 60000 },
    );
  }

  @Post('experiments/:experimentId/grid')
  @Needs(['experiment.run', 'config.edit', 'experiment.view', 'config.view'], projectInAddress)
  grid(
    @Param('projectId') project: string,
    @Param('experimentId', ParseUUIDPipe) id: string,
    @Body({ schema: gridSchema }) grid: Grid,
    @CurrentCaller() caller: Caller,
  ) {
    return this.db.$transaction(
      async (db) => buildGrid(db, project, id, grid, await this.limits.read(db), caller, true),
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
    return followUp(this.db, this.planner, project, id, caller.id, input.gapPoints);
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
    if (plan.analysis.groupBy === 'agent')
      throw new BadRequestException('Group by measure, grader or turn grouping off.');
    if (plan.settings.profiles.mode === 'each_agents_own')
      throw new BadRequestException(
        'Choose one profile version or No profile for the default config.',
      );
    await this.db.$transaction(async (tx) => {
      const before = await storedDefaults(tx, projectId);
      if (before.reviewMode !== reviewMode && !platformGrants(caller)['policy.edit'])
        throw new ForbiddenException();
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'setting_changed',
        targetKind: 'project',
        targetId: projectId,
        targetName: 'Project defaults',
        projectId,
      });
      await tx.project.update({
        where: { id: projectId },
        data: { startingMode: reviewMode, experimentDefaults: toJson(plan) },
      });
    });
    return this.defaults(projectId);
  }
}
