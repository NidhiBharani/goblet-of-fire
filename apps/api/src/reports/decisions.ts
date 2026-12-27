import type { Db } from '../trail/sources.js';
import { decisionsSchema } from './report.schema.js';

export async function decisions(db: Db, experimentId: string, number?: number) {
  const rows = await db.reportDecision.findMany({
    where: { experimentId, ...(number === undefined ? {} : { number }) },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    select: { decision: true, reason: true, number: true, name: true, accountId: true, at: true },
  });
  return decisionsSchema.parse(rows.map((row) => ({ ...row, at: row.at.toISOString() })));
}
