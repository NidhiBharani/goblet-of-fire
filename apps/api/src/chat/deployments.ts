import { z } from 'zod';
import { chatCalls } from '../experiments/priced-calls.js';
import { Prisma, type Deployment, type DeploymentChannel } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { fail, missing } from './config.js';
import type { Tx } from '../database/database.js';

/** Hold through admission only. All management writes lock the project first. */
export async function requireDeployment(
  tx: Tx,
  projectId: string,
  id: string,
  channel: DeploymentChannel,
) {
  if (!isId(id)) missing();
  await tx.$executeRaw`SELECT 1 FROM "Project" WHERE id=${projectId}::uuid FOR SHARE`;
  const d = await tx.deployment.findUnique({
    where: { id, projectId, channel, archivedAt: null, project: { demo: false, archivedAt: null } },
  });
  if (!d) missing();
  if (!d.enabled) fail(409, 'deployment_disabled', 'This deployment is disabled.');
  return d;
}

export async function deploymentCharges(tx: Tx, ids: string[], now = new Date()) {
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const rows = await tx.$queryRaw`
    SELECT "deploymentId", COALESCE(SUM(usd),0)::numeric AS "spentTodayUsd",
           (COUNT(DISTINCT "replyId") FILTER (WHERE usd IS NULL))::int AS "unknownReplies"
    FROM (${chatCalls}) calls WHERE "deploymentId"=ANY(${ids}::uuid[]) AND "createdAt">=${today}
    GROUP BY "deploymentId"`;
  const charges = z
    .array(
      z.object({
        deploymentId: z.guid(),
        spentTodayUsd: z.instanceof(Prisma.Decimal),
        unknownReplies: z.number(),
      }),
    )
    .parse(rows);
  return new Map(
    charges.map(({ deploymentId, spentTodayUsd, unknownReplies }) => [
      deploymentId,
      { spentTodayUsd: spentTodayUsd.toNumber(), unknownReplies },
    ]),
  );
}

async function spendReached(tx: Tx, d: Deployment) {
  const spent = (await deploymentCharges(tx, [d.id])).get(d.id)?.spentTodayUsd ?? 0;
  return d.dailySpendUsd.lte(spent);
}

// A replay reserves all of its turns at admission. Earlier replies may have
// spent the remaining daily allowance before the next turn is ready.
export async function replayStop(tx: Tx, id: string, versionId: string | null) {
  const deployment = await tx.deployment.findUniqueOrThrow({ where: { id } });
  if (!deployment.enabled) return 'Deployment disabled';
  if (deployment.configVersionId !== versionId) return 'Deployment version changed';
  if (await spendReached(tx, deployment)) return 'Daily spend limit reached';
  return null;
}

// Called inside the same serialized admission transaction as insertion of
// the replies.
export async function admitDeployment(tx: Tx, d: Deployment, count: number) {
  if (await spendReached(tx, d))
    fail(
      429,
      'daily_spend_reached',
      'This deployment reached its daily spend limit. Try again after midnight UTC.',
    );
  const { callsPerMinute } = d;
  if (count > callsPerMinute)
    fail(
      429,
      'calls_per_minute_reached',
      'This deployment cannot accept that many messages in one minute.',
    );
  if (!count) return;
  const first = await tx.chatReply.findFirst({
    where: {
      session: { chat: { deploymentId: d.id } },
      createdAt: { gt: new Date(Date.now() - 60000) },
    },
    orderBy: { createdAt: 'desc' },
    skip: callsPerMinute - count,
    select: { createdAt: true },
  });
  if (first)
    fail(429, 'calls_per_minute_reached', 'This deployment reached its calls per minute limit.', {
      retryAfter: Math.max(1, Math.ceil((first.createdAt.getTime() + 60000 - Date.now()) / 1000)),
    });
}
