import { createHash } from 'node:crypto';
import { fail, type Tx } from './config.js';

export function digest(key: string) {
  return createHash('sha256').update(key).digest('hex');
}
export async function limits(tx: Tx, agentId: string) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const where = { reply: { agentId, createdAt: { gte: today } } };
  const configured = await tx.apiLimits.findUnique({ where: { agentId } });
  const sum = await tx.chatModelCall.aggregate({ where, _sum: { costUsd: true } });
  const unknown = await tx.chatModelCall.findMany({
    where: { ...where, costUsd: null },
    distinct: ['replyId'],
    select: { replyId: true },
  });
  return {
    callsPerMinute: configured?.callsPerMinute ?? 20,
    dailySpendUsd: configured?.dailySpendUsd.toNumber() ?? 2,
    spentTodayUsd: sum._sum.costUsd?.toNumber() ?? 0,
    unknownReplies: unknown.length,
  };
}
export async function admit(tx: Tx, agentId: string, count: number) {
  const { callsPerMinute, dailySpendUsd, spentTodayUsd } = await limits(tx, agentId);
  if (spentTodayUsd >= dailySpendUsd)
    fail(
      429,
      'daily_spend_reached',
      'This agent reached its daily spend limit. Try again after midnight UTC.',
    );
  const recent = await tx.chatReply.findMany({
    where: { agentId, createdAt: { gt: new Date(Date.now() - 60000) } },
    orderBy: { createdAt: 'asc' },
    select: { createdAt: true },
  });
  if (recent.length + count > callsPerMinute) {
    const first = recent[recent.length + count - callsPerMinute - 1];
    const retryAfter = Math.max(
      1,
      Math.ceil(((first?.createdAt.getTime() ?? Date.now()) + 60000 - Date.now()) / 1000),
    );
    fail(429, 'calls_per_minute_reached', 'This agent reached its calls per minute limit.', {
      retryAfter,
    });
  }
}
