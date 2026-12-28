import { Controller, Get, Inject, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { csv, download } from './export.js';
import { exportQuery, type ExportQuery } from './export.schema.js';

@Controller('projects/:projectId/experiments/:experimentId/export')
export class ExportController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get()
  @Needs('result.export', projectInAddress)
  async read(
    @Param('projectId') projectId: string,
    @Param('experimentId') id: string,
    @Query({ schema: exportQuery }) q: ExportQuery,
    @Res({ passthrough: true }) response: Response,
  ) {
    const data = await download(
      this.db,
      projectId,
      id,
      q['awaiting-diagnosis'] === 'left-out',
      q.scoring,
    );
    response.attachment('experiment-' + id + '.' + q.format);
    return q.format === 'json' ? data : csv(data);
  }
}
