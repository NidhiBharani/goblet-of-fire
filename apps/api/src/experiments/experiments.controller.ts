import { RecordedPages } from '../platform/demo.js';
import { filtersSchema, type TrialFilters } from '../trials/failures.schema.js';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs, type FindTarget } from '../access/needs.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  concurrentTrialsSchema,
  copySchema,
  draftSchema,
  experimentFiltersSchema,
  type ExperimentFilters,
  newExperimentSchema,
  repeatSchema,
  type Repeat,
  type RepeatPreview,
  startSchema,
  type ConcurrentTrials,
  type Copy,
  type CopyPreview,
  type Draft,
  type ExperimentAnswer,
  type ExperimentList,
  type ExperimentTrial,
  type MadeExperiment,
  type NewExperiment,
  type Start,
} from './experiment.schema.js';
import { ExperimentControls } from './experiment-controls.js';
import { Experiments } from './experiments.js';
import {
  saveEvaluatedSchema,
  type SaveEvaluated,
  exploratoryPairSchema,
  type ExploratoryPair,
  type ExploratoryResults,
  type TaskResults,
  type Results,
  type SpendReport,
} from './results.schema.js';
import type { StatisticalCalibrationAnswer } from './statistical-calibration.schema.js';
import type { Validity } from './validity.schema.js';
import { spendingCapSchema, type SpendingCap } from './plan.js';
import type { RunEvent } from './run-event.schema.js';

/** For routes about one experiment, as `:experimentId`. One that is not there has no owner. */
export const experimentInAddress: FindTarget = async (params, database) => {
  const project = await projectInAddress(params, database);
  if (!project) return undefined;
  const { projectId } = project;
  const { experimentId: id } = params;
  const experiment = isId(id)
    ? await database.experiment.findUnique({
        where: { id, projectId },
        select: { ownerId: true },
      })
    : null;
  return { projectId, ...experiment };
};

@RecordedPages()
@Controller('projects/:projectId/experiments')
export class ExperimentsController {
  constructor(
    @Inject(Experiments) private readonly experiments: Experiments,
    @Inject(ExperimentControls) private readonly controls: ExperimentControls,
  ) {}

  @Get()
  @Needs('experiment.view', projectInAddress)
  async list(
    @Param('projectId') projectId: string,
    @Query({ schema: experimentFiltersSchema }) filters: ExperimentFilters,
  ): Promise<ExperimentList> {
    return this.experiments.list(projectId, filters);
  }

  @Post()
  @Needs(['experiment.run', 'experiment.view', 'config.view'], projectInAddress)
  async create(
    @Param('projectId') projectId: string,
    @Body({ schema: newExperimentSchema }) experiment: NewExperiment,
    @CurrentCaller() caller: Caller,
  ): Promise<MadeExperiment> {
    return this.experiments.create(projectId, experiment, caller.id);
  }

  @Get(':experimentId')
  @Needs('experiment.view', projectInAddress)
  async read(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<ExperimentAnswer> {
    return this.experiments.read(projectId, id);
  }

  @Get(':experimentId/config-versions')
  @Needs('experiment.view', projectInAddress)
  configVersions(@Param('projectId') projectId: string, @Param('experimentId') id: string) {
    return this.experiments.configVersions(projectId, id);
  }

  /** Editing a reusable config in the same request needs its own permission. */
  @Put(':experimentId')
  @Needs(['experiment.run', 'experiment.view', 'config.view'], projectInAddress)
  async save(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Body({ schema: draftSchema }) draft: Draft,
    @CurrentCaller() caller: Caller,
  ): Promise<ExperimentAnswer> {
    return this.experiments.save(projectId, id, draft, caller);
  }

  /** What a copy would hold, for a person to look at before it is made. */
  @Get(':experimentId/copy-preview')
  @Needs(['experiment.view', 'experiment.run', 'config.view'], projectInAddress)
  async previewCopy(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<CopyPreview> {
    return this.experiments.previewCopy(projectId, id);
  }

  /** Makes a draft of the caller's own with the plan of an experiment in any state. */
  @Post(':experimentId/copies')
  @Needs(['experiment.view', 'experiment.run', 'config.view'], projectInAddress)
  async copy(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Body({ schema: copySchema }) copy: Copy,
    @CurrentCaller() caller: Caller,
  ): Promise<MadeExperiment> {
    return this.experiments.copy(projectId, id, copy, caller.id);
  }

  @Get(':experimentId/repeat-preview')
  @Needs(['experiment.view', 'experiment.run', 'config.view'], projectInAddress)
  async previewRepeat(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<RepeatPreview> {
    return this.experiments.previewRepeat(projectId, id);
  }

  @Post(':experimentId/repeats')
  @Needs(['experiment.view', 'experiment.run', 'config.view'], projectInAddress)
  async repeat(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Body({ schema: repeatSchema }) repeat: Repeat,
    @CurrentCaller() caller: Caller,
  ): Promise<MadeExperiment> {
    return this.experiments.repeat(projectId, id, repeat, caller.id);
  }

  /** Locks the plan and starts the run. The orchestrator takes the trials from the database. */
  @Post(':experimentId/start')
  @Needs(['experiment.run', 'experiment.view', 'config.view'], projectInAddress)
  @HttpCode(202)
  async start(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Body({ schema: startSchema }) start: Start,
    @CurrentCaller() caller: Caller,
  ): Promise<ExperimentAnswer> {
    return this.experiments.start(projectId, id, start, caller);
  }

  /** Starts no new trial, and lets those that are going end. */
  @Post(':experimentId/pause')
  @Needs('experiment.control', experimentInAddress)
  @HttpCode(200)
  async pause(
    @Param('projectId') projectId: string,
    @Param('experimentId') experimentId: string,
    @CurrentCaller() { id: accountId }: Caller,
  ): Promise<ExperimentAnswer> {
    await this.controls.pause({ projectId, experimentId, accountId });
    return this.experiments.read(projectId, experimentId);
  }

  /** Goes on with the trials that have no result. */
  @Post(':experimentId/resume')
  @Needs('experiment.control', experimentInAddress)
  @HttpCode(200)
  async resume(
    @Param('projectId') projectId: string,
    @Param('experimentId') experimentId: string,
    @CurrentCaller() { id: accountId }: Caller,
  ): Promise<ExperimentAnswer> {
    await this.controls.resume({ projectId, experimentId, accountId });
    return this.experiments.read(projectId, experimentId);
  }

  /** Stops the experiment for good, with the trials that are going. */
  @Post(':experimentId/cancel')
  @Needs('experiment.control', experimentInAddress)
  @HttpCode(200)
  async cancel(
    @Param('projectId') projectId: string,
    @Param('experimentId') experimentId: string,
    @CurrentCaller() { id: accountId }: Caller,
  ): Promise<ExperimentAnswer> {
    await this.controls.cancel({ projectId, experimentId, accountId });
    return this.experiments.read(projectId, experimentId);
  }

  @Put(':experimentId/spending-cap')
  @Needs('experiment.control', experimentInAddress)
  async raiseCap(
    @Param('projectId') projectId: string,
    @Param('experimentId') experimentId: string,
    @Body({ schema: spendingCapSchema }) cap: SpendingCap,
    @CurrentCaller() { id: accountId }: Caller,
  ): Promise<ExperimentAnswer> {
    await this.controls.raiseCap({ projectId, experimentId, accountId }, cap);
    return this.experiments.read(projectId, experimentId);
  }

  /** While it runs or is paused. In a draft it is a part of the plan, and is saved with it. */
  @Put(':experimentId/concurrent-trials')
  @Needs('experiment.control', experimentInAddress)
  async changeConcurrentTrials(
    @Param('projectId') projectId: string,
    @Param('experimentId') experimentId: string,
    @Body({ schema: concurrentTrialsSchema }) { concurrentTrials }: ConcurrentTrials,
    @CurrentCaller() { id: accountId }: Caller,
  ): Promise<ExperimentAnswer> {
    const control = { projectId, experimentId, accountId };
    await this.controls.changeConcurrentTrials(control, concurrentTrials);
    return this.experiments.read(projectId, experimentId);
  }

  /** What happened while it ran, in order. Empty for a draft. */
  @Get(':experimentId/run-events')
  @Needs('experiment.view', projectInAddress)
  async runEvents(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<RunEvent[]> {
    return this.experiments.readRunEvents(projectId, id);
  }

  /** In the run order. Empty for a draft. */
  @Get(':experimentId/trials')
  @Needs('experiment.view', projectInAddress)
  async trials(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Query({ schema: filtersSchema }) filters: TrialFilters,
  ): Promise<ExperimentTrial[]> {
    return this.experiments.readTrials(projectId, id, filters);
  }

  @Get(':experimentId/results')
  @Needs('experiment.view', projectInAddress)
  async results(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<Results> {
    return this.experiments.readResults(projectId, id);
  }

  @Get(':experimentId/results/spend')
  @Needs('experiment.view', projectInAddress)
  async spend(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<SpendReport> {
    return this.experiments.spend(projectId, id);
  }

  @Get(':experimentId/results/tasks')
  @Needs('experiment.view', projectInAddress)
  async tasks(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<TaskResults> {
    return this.experiments.taskResults(projectId, id);
  }

  @Post(':experimentId/results/save-configs')
  @Needs(['experiment.view', 'config.view', 'config.edit'], projectInAddress)
  saveEvaluated(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Body({ schema: saveEvaluatedSchema }) input: SaveEvaluated,
    @CurrentCaller() caller: Caller,
  ) {
    return this.experiments.saveEvaluated(projectId, id, caller.id, input);
  }

  @Get(':experimentId/results/exploratory')
  @Needs('experiment.view', projectInAddress)
  async exploratory(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Query({ schema: exploratoryPairSchema }) pair: ExploratoryPair,
  ): Promise<ExploratoryResults> {
    return this.experiments.explore(projectId, id, pair);
  }

  /** Refused for a draft, as its design can still change. */
  @Get(':experimentId/statistical-calibration')
  @Needs('experiment.view', projectInAddress)
  async statisticalCalibration(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<StatisticalCalibrationAnswer> {
    return this.experiments.readStatisticalCalibration(projectId, id);
  }

  /** The settings its trials really had, and its judge. Refused for a draft, which has run nothing. */
  @Get(':experimentId/validity')
  @Needs('experiment.view', projectInAddress)
  async validity(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<Validity> {
    return this.experiments.readValidity(projectId, id);
  }
}
