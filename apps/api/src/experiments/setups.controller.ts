import { recordActivity } from '../platform/activity.js';
import { checkTarget } from '../access/access.guard.js';
import { requireDraftOwner } from './matrix.js';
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
      await this.db.savedSetup.findMany({
        where: { projectId, archivedAt: null, disabled: false },
        orderBy: { name: 'asc' },
      }),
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
    const source = await reusedPlan(this.db, projectId, effectivePlan(experiment));
    const plan = storedSetupSchema.shape.plan.strip().parse(source);
    const { matrix } = source;
    if (matrix) {
      if (!input.includeMatrix)
        throw new ConflictException(
          'Confirm sharing the matrix settings in this setup or copy the experiment.',
        );
      requireDraftOwner(caller, experiment.ownerId);
      checkTarget(caller, 'config.edit', { projectId });
      plan.matrixRequest = {
        ...matrix.request,
        selected: matrix.cells.filter((c) => c.selected).map((c) => c.key),
        ...(matrix.baseline && { baseline: matrix.baseline }),
      };
      plan.baselineId = null;
      plan.compared = [];
      delete plan.comparisons;
    }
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
    await this.db.$transaction(async (tx) => {
      if (
        !(
          await tx.savedSetup.deleteMany({
            where: { id, projectId, archivedAt: null, ownerId: setup.ownerId },
          })
        ).count
      )
        throw new ConflictException('This setup changed. Refresh and try again.');
      await recordActivity(tx, {
        projectId,
        accountId: caller.id,
        action: 'item_deleted',
        targetKind: 'saved_setup',
        targetId: id,
        targetName: setup.name,
      });
    });
  }
}
