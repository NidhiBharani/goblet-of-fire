import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs, type FindTarget } from '../access/needs.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  concurrentTrialsSchema,
  copySchema,
  draftSchema,
  newExperimentSchema,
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
import { Experiments } from './experiments.js';
import {
  exploratoryPairSchema,
  type ExploratoryPair,
  type ExploratoryResults,
  type TaskResults,
  type Results,
} from './results.schema.js';
import type { StatisticalCalibrationAnswer } from './statistical-calibration.schema.js';

/** For routes about one experiment, as `:experimentId`. One that is not there has no owner. */
const experimentInAddress: FindTarget = async (params, database) => {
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

@Controller('projects/:projectId/experiments')
export class ExperimentsController {
  constructor(@Inject(Experiments) private readonly experiments: Experiments) {}

  @Get()
  @Needs('experiment.view', projectInAddress)
  async list(@Param('projectId') projectId: string): Promise<ExperimentList> {
    return this.experiments.list(projectId);
  }

  @Post()
  @Needs('experiment.run', projectInAddress)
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

  /**
   * A draft holds its hypothesis and can carry changes to its configs, so it is changed only by
   * those who may write the one and edit the other.
   */
  @Put(':experimentId')
  @Needs(['experiment.run', 'config.edit', 'report.edit'], experimentInAddress)
  async save(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Body({ schema: draftSchema }) draft: Draft,
    @CurrentCaller() caller: Caller,
  ): Promise<ExperimentAnswer> {
    return this.experiments.save(projectId, id, draft, caller.id);
  }

  /** What a copy would hold, for a person to look at before it is made. */
  @Get(':experimentId/copy-preview')
  @Needs(['experiment.view', 'experiment.run'], projectInAddress)
  async previewCopy(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<CopyPreview> {
    return this.experiments.previewCopy(projectId, id);
  }

  /** Makes a draft of the caller's own with the plan of an experiment in any state. */
  @Post(':experimentId/copies')
  @Needs(['experiment.view', 'experiment.run'], projectInAddress)
  async copy(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Body({ schema: copySchema }) copy: Copy,
    @CurrentCaller() caller: Caller,
  ): Promise<MadeExperiment> {
    return this.experiments.copy(projectId, id, copy, caller.id);
  }

  /** While it runs. In a draft it is a part of the plan, and is saved with it. */
  @Put(':experimentId/concurrent-trials')
  @Needs('experiment.control', experimentInAddress)
  async changeConcurrentTrials(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Body({ schema: concurrentTrialsSchema }) change: ConcurrentTrials,
  ): Promise<ExperimentAnswer> {
    return this.experiments.changeConcurrentTrials(projectId, id, change);
  }

  /** Locks the plan and starts the run. The orchestrator takes the trials from the database. */
  @Post(':experimentId/start')
  @Needs(['experiment.run', 'experiment.control'], experimentInAddress)
  @HttpCode(202)
  async start(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Body({ schema: startSchema }) start: Start,
    @CurrentCaller() caller: Caller,
  ): Promise<ExperimentAnswer> {
    return this.experiments.start(projectId, id, start, caller.id);
  }

  /** In the run order. Empty for a draft. */
  @Get(':experimentId/trials')
  @Needs('experiment.view', projectInAddress)
  async trials(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<ExperimentTrial[]> {
    return this.experiments.readTrials(projectId, id);
  }

  @Get(':experimentId/results')
  @Needs('experiment.view', projectInAddress)
  async results(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<Results> {
    return this.experiments.readResults(projectId, id);
  }

  @Get(':experimentId/results/tasks')
  @Needs('experiment.view', projectInAddress)
  async tasks(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
  ): Promise<TaskResults> {
    return this.experiments.taskResults(projectId, id);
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
}
