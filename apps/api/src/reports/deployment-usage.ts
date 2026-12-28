import { z } from 'zod';
import { deploymentCharges } from '../chat/deployments.js';
import type { Db } from '../trail/sources.js';

const days = 7;
const dayMs = 86_400_000;

// Accepted messages occupy rate-limit places. Model calls, which can number
// several per message, are counted separately for daily spend.
export async function deploymentUsage(db: Db, projectId: string | null) {
  const now = new Date();
  const since = new Date(now.getTime() - days * dayMs);
  const callsByDay = Array.from({ length: days }, () => 0);
  const rows = projectId
    ? await db.deployment.findMany({
        where: { projectId },
        orderBy: [{ name: 'asc' }, { channel: 'asc' }],
        include: {
          sharedAllowance: { include: { deployments: { select: { id: true } } } },
          configVersion: {
            select: { number: true, config: { select: { projectId: true, name: true } } },
          },
          _count: { select: { chats: { where: { createdAt: { gt: since, lte: now } } } } },
        },
      })
    : [];
  const ids = rows.map((d) => d.id);
  const counts = new Map(ids.map((id) => [id, { calls: 0, callsLastMinute: 0 }]));
  if (ids.length) {
    const traffic = z
      .array(
        z.object({
          id: z.guid(),
          age: z.int(),
          calls: z.int(),
          recent: z.int(),
        }),
      )
      .parse(
        await db.$queryRaw`
      SELECT c."deploymentId" AS id,
             floor(extract(epoch FROM (${now}::timestamptz - r."createdAt")) / 86400)::int AS age,
             count(*)::int AS calls,
             (count(*) FILTER (WHERE r."createdAt" > ${new Date(now.getTime() - 60000)}))::int AS recent
      FROM "ChatReply" r JOIN "ChatSession" s ON s.id=r."sessionId" JOIN "Chat" c ON c.id=s."chatId"
      WHERE c."deploymentId"=ANY(${ids}::uuid[])
        AND r."createdAt" > ${since} AND r."createdAt" <= ${now}
      GROUP BY c."deploymentId", age`,
      );
    for (const row of traffic) {
      const slot = days - row.age - 1;
      callsByDay[slot] = (callsByDay[slot] ?? 0) + row.calls;
      const count = counts.get(row.id);
      if (count) {
        count.calls += row.calls;
        count.callsLastMinute += row.recent;
      }
    }
  }
  const charges = await deploymentCharges(db, ids, now);
  const deployments = rows.map((d) => {
    const {
      id,
      name,
      channel,
      enabled,
      callsPerMinute,
      dailySpendUsd,
      configVersionId,
      configVersion,
      sharedAllowance,
    } = d;
    const shared = sharedAllowance?.deployments.map((item) => item.id) ?? [];
    return {
      id,
      name,
      channel,
      enabled,
      configVersionId,
      version:
        configVersion?.config.projectId === projectId
          ? { name: configVersion.config.name, number: configVersion.number }
          : null,
      chats: channel === 'chat' ? d._count.chats : 0,
      callsPerMinute,
      dailySpendUsd: dailySpendUsd.toNumber(),
      ...counts.get(id),
      ...charges([id]),
      sharedAllowance: sharedAllowance && {
        callsPerMinute: sharedAllowance.callsPerMinute,
        dailySpendUsd: sharedAllowance.dailySpendUsd.toNumber(),
        callsLastMinute: shared.reduce(
          (total, id) => total + (counts.get(id)?.callsLastMinute ?? 0),
          0,
        ),
        ...charges(shared),
      },
    };
  });
  return {
    deployments,
    liveUsage: {
      value: callsByDay.reduce((n, calls) => n + calls, 0),
      chats: deployments.reduce((n, d) => n + d.chats, 0),
      deployments: deployments.filter((d) => d.chats || d.calls).length,
      callsByDay,
      period: 'Last 7 days',
    },
  };
}
