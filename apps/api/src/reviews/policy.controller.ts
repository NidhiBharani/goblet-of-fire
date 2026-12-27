import { recordActivity } from '../platform/activity.js';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Body, Controller, Get, Put, Inject, Param, NotFoundException } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { policySchema, type ReviewPolicy } from './label.schema.js';

@Controller('projects/:projectId/review-policy')
export class PolicyController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get()
  @Needs('project.view', projectInAddress)
  async read(@Param('projectId') id: string) {
    return policySchema.parse(
      await this.db.project.findUnique({
        where: { id },
        select: { startingMode: true, incompleteReview: true },
      }),
    );
  }
  @Put()
  @Needs('policy.edit')
  async set(
    @CurrentCaller() caller: Caller,
    @Param('projectId') id: string,
    @Body({ schema: policySchema }) data: ReviewPolicy,
  ) {
    await this.db.$transaction(async (tx) => {
      if (!isId(id) || !(await tx.project.updateMany({ where: { id }, data })).count)
        throw new NotFoundException();
      await recordActivity(tx, {
        accountId: caller.id,
        action: 'setting_changed',
        targetKind: 'project',
        targetId: id,
        projectId: id,
        targetName: 'Review policy',
      });
    });
    return data;
  }
}
