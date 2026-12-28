import { createHash } from 'node:crypto';
import { fail, type Tx } from './config.js';

export function invalidKey(): never {
  return fail(401, 'invalid_key', 'Supply an active key for this agent.');
}
export function digest(key: string) {
  return createHash('sha256').update(key).digest('hex');
}
export async function limits(tx: Tx, agentId: string) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const where = { reply: { agentId, createdAt: { gte: today } } };
  const configured = await tx.apiLimits.findUnique({ where: { agentId } });
  const sum = await tx.chatModelCall.aggregate({ where, _sum: { costUsd: true } });
  const unknownReplies = await tx.chatReply.count({
    where: { ...where.reply, calls: { some: { costUsd: null } } },
  });
  return {
    callsPerMinute: configured?.callsPerMinute ?? 20,
    dailySpendUsd: configured?.dailySpendUsd.toNumber() ?? 2,
    spentTodayUsd: sum._sum.costUsd?.toNumber() ?? 0,
    unknownReplies,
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
