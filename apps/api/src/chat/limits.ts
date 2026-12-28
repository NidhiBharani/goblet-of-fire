import { chatCalls } from '../experiments/priced-calls.js';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { fail, type Tx } from './config.js';

export function invalidKey(): never {
  return fail(401, 'invalid_key', 'Supply an active key for this API deployment.');
}
export function digest(key: string) {
  return createHash('sha256').update(key).digest('hex');
}
export async function limits(tx: Tx, agentId: string) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const configured = await tx.apiLimits.findUnique({ where: { agentId } });
  const rows = await tx.$queryRaw`
    SELECT COALESCE(SUM(usd),0)::float8 AS "spentTodayUsd",
           (COUNT(DISTINCT "replyId") FILTER (WHERE usd IS NULL))::int AS "unknownReplies"
    FROM (${chatCalls}) calls WHERE "agentId"=${agentId}::uuid AND "createdAt">=${today}`;
  const spend = z
    .tuple([z.object({ spentTodayUsd: z.number(), unknownReplies: z.number() })])
    .parse(rows)[0];
  return {
    callsPerMinute: configured?.callsPerMinute ?? 20,
    dailySpendUsd: configured?.dailySpendUsd.toNumber() ?? 2,
    ...spend,
  };
}
export function reached({ spentTodayUsd, dailySpendUsd }: Awaited<ReturnType<typeof limits>>) {
  return spentTodayUsd >= dailySpendUsd;
}
export async function admit(tx: Tx, agentId: string, count: number) {
  const current = await limits(tx, agentId);
  const { callsPerMinute } = current;
  if (reached(current))
    fail(
      429,
      'daily_spend_reached',
      'This agent reached its daily spend limit. Try again after midnight UTC.',
    );
  // The oldest of the newest replies that occupy the required places is
  // the one that must expire. This also handles a newly lowered limit.
  const places = Math.min(count, callsPerMinute);
  const first = await tx.chatReply.findFirst({
    where: { agentId, createdAt: { gt: new Date(Date.now() - 60000) } },
    orderBy: { createdAt: 'desc' },
    skip: callsPerMinute - places,
    select: { createdAt: true },
  });
  if (first) {
    const retryAfter = Math.max(
      1,
      Math.ceil((first.createdAt.getTime() + 60000 - Date.now()) / 1000),
    );
    fail(429, 'calls_per_minute_reached', 'This agent reached its calls per minute limit.', {
      retryAfter,
    });
  }
}
