import { RecordedPages } from '../platform/demo.js';
import { dashboard } from './dashboard.js';
import { runQuery } from '../trail/trail.schema.js';
import { CurrentCaller, type Caller } from '../access/caller.js';
import type { z } from 'zod';
import { Controller, Get, Inject, NotFoundException, Param, Query } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { SETTINGS, type Settings } from '../settings.js';
import { CheckReply } from './check-reply.js';
import { filters, pair, detailQuery, type Filters, type Pair } from './runs.schema.js';
import { listRuns, compareRuns, runDetail } from './runs.js';

@RecordedPages()
@Controller('projects/:projectId')
export class RunsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(CheckReply) private readonly checks: CheckReply,
  ) {}
  @Get('dashboard')
  @Needs('experiment.view', projectInAddress)
  dashboard(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Query({ schema: runQuery }) q: z.infer<typeof runQuery>,
  ) {
    return dashboard(this.db, this.settings.gradingUrl, this.checks, projectId, caller, {
      ...q,
      scoring: 'original',
    });
  }
  @Get('runs')
  @Needs('experiment.view', projectInAddress)
  list(@Param('projectId') projectId: string, @Query({ schema: filters }) q: Filters) {
    return listRuns(this.db, this.settings.gradingUrl, this.checks, projectId, q);
  }
  @Get('runs/compare')
  @Needs('experiment.view', projectInAddress)
  async compare(@Param('projectId') projectId: string, @Query({ schema: pair }) q: Pair) {
    return compareRuns(
      await listRuns(this.db, this.settings.gradingUrl, this.checks, projectId, q, [q.a, q.b]),
      q,
    );
  }
  @Get('runs/:runId')
  @Needs('experiment.view', projectInAddress)
  async detail(
    @Param('projectId') projectId: string,
    @Param('runId') id: string,
    @Query({ schema: detailQuery }) q: Filters,
  ) {
    if (!isId(id)) throw new NotFoundException();
    const history = await listRuns(this.db, this.settings.gradingUrl, this.checks, projectId, q, [
      id,
    ]);
    return runDetail(this.db, history);
  }
}
