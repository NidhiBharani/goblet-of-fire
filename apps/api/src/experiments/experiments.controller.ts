import { Body, Controller, Get, Inject, Param, Post, Put } from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs, type FindTarget } from '../access/needs.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  draftSchema,
  newExperimentSchema,
  type Draft,
  type ExperimentAnswer,
  type ExperimentSummary,
  type MadeExperiment,
  type NewExperiment,
} from './experiment.schema.js';
import { Experiments } from './experiments.js';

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
  async list(@Param('projectId') projectId: string): Promise<ExperimentSummary[]> {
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
  ): Promise<ExperimentAnswer> {
    return this.experiments.save(projectId, id, draft);
  }
}
