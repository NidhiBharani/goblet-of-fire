import { reusedPlan } from './draft-profile.js';
import { effectivePlan } from './plan.js';
import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { noSuchExperiment } from './no-such-experiment.js';
import {
  newSetupSchema,
  setupSchema,
  setupsSchema,
  storedSetupSchema,
  type NewSetup,
} from './options.schema.js';

@Controller('projects/:projectId/saved-setups')
export class SetupsController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get()
  @Needs(['experiment.run', 'experiment.view', 'config.view'], projectInAddress)
  async list(@Param('projectId') projectId: string) {
    return setupsSchema.parse(
      await this.db.savedSetup.findMany({ where: { projectId }, orderBy: { name: 'asc' } }),
    );
  }
  @Post()
  @Needs(['experiment.run', 'experiment.view', 'config.view'], projectInAddress)
  async save(
    @Param('projectId') projectId: string,
    @Body({ schema: newSetupSchema }) input: NewSetup,
    @CurrentCaller() caller: Caller,
  ) {
    const experiment = await this.db.experiment.findUnique({
      where: { projectId, archivedAt: null, id: input.experimentId },
    });
    if (!experiment) throw noSuchExperiment();
    const plan = storedSetupSchema.shape.plan
      .strip()
      .parse(await reusedPlan(this.db, projectId, effectivePlan(experiment)));
    if (plan.matrix)
      throw new ConflictException(
        'A matrix belongs to its experiment. Copy the experiment to reuse it.',
      );
    const [row] = await this.db.savedSetup.createManyAndReturn({
      data: [{ projectId, ownerId: caller.id, name: input.name, plan: toJson(plan) }],
      skipDuplicates: true,
    });
    if (!row) throw new ConflictException('A setup already has this name.');
    return setupSchema.parse(row);
  }
  @Delete(':setupId')
  @HttpCode(204)
  @Needs(['experiment.run', 'experiment.view', 'config.view'], projectInAddress)
  async remove(
    @Param('projectId') projectId: string,
    @Param('setupId', ParseUUIDPipe) id: string,
    @CurrentCaller() caller: Caller,
  ) {
    const setup = await this.db.savedSetup.findUnique({ where: { id, projectId } });
    if (!setup) throw new NotFoundException();
    if (!caller.admin && caller.id !== setup.ownerId) throw new ForbiddenException();
    await this.db.savedSetup.delete({ where: { id } });
  }
}
