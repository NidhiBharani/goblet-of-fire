import { Controller, Get, Inject, Query } from '@nestjs/common';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { activityPage, activityQuery, type ActivityPage } from './platform.schema.js';
import type { z } from 'zod';

@Controller('activity')
export class ActivityController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get()
  @Needs('activity.view')
  async list(
    @Query({ schema: activityQuery }) q: z.infer<typeof activityQuery>,
  ): Promise<ActivityPage> {
    const rows = await this.db.activityEntry.findMany({
      where: {
        ...(q.person ? { accountId: q.person } : {}),
        ...(q.signIns ? { action: { not: 'signed_in' } } : {}),
        ...(q.action ? { action: q.action } : {}),
        at: {
          ...(q.from ? { gte: new Date(q.from) } : {}),
          ...(q.to ? { lte: new Date(q.to.length === 10 ? q.to + 'T23:59:59.999Z' : q.to) } : {}),
        },
      },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: 51,
      ...(q.before ? { cursor: { id: q.before }, skip: 1 } : {}),
    });
    return activityPage.parse({
      entries: rows.slice(0, 50).map((r) => ({ ...r, at: r.at.toISOString() })),
      before: rows.length > 50 ? rows[49]?.id : null,
    });
  }
}
