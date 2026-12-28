import { z } from 'zod';
import { chatCalls } from '../experiments/priced-calls.js';
import type { Deployment, DeploymentChannel } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { type ChatConfigs, fail, missing, type Tx } from './config.js';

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
    where: { id, projectId, channel, project: { demo: false, archivedAt: null } },
  });
  if (!d) missing();
  if (!d.enabled || !d.configVersionId)
    fail(409, 'deployment_disabled', 'This deployment is disabled.');
  return d;
}

export async function resolveDeployment(tx: Tx, configs: ChatConfigs, d: Deployment) {
  const configVersionId = d.configVersionId ?? missing();
  const frozen = d.legacyAgentId
    ? await tx.legacyDeploymentProfile.findUnique({
        where: { deploymentId_configVersionId: { deploymentId: d.id, configVersionId } },
        select: { profileVersionId: true },
      })
    : null;
  return configs.resolve(
    tx,
    d.projectId,
    null,
    configVersionId,
    undefined,
    409,
    frozen ?? undefined,
  );
}

export async function deploymentSpend(tx: Tx, ids: string[]) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const rows = await tx.$queryRaw`
    SELECT COALESCE(SUM(usd),0)::float8 AS "spentTodayUsd",
           (COUNT(DISTINCT "replyId") FILTER (WHERE usd IS NULL))::int AS "unknownReplies"
    FROM (${chatCalls}) calls WHERE "deploymentId"=ANY(${ids}::uuid[]) AND "createdAt">=${today}`;
  return z
    .tuple([z.object({ spentTodayUsd: z.number(), unknownReplies: z.number() })])
    .parse(rows)[0];
}

type Limits = Pick<Deployment, 'callsPerMinute' | 'dailySpendUsd'>;
async function allowances(tx: Tx, d: Deployment) {
  const caps: { ids: string[]; limits: Limits }[] = [{ ids: [d.id], limits: d }];
  if (d.legacyAgentId) {
    const shared = await tx.apiLimits.findUniqueOrThrow({
      where: { agentId: d.legacyAgentId },
      include: { deployments: { select: { id: true } } },
    });
    caps.push({ ids: shared.deployments.map((item) => item.id), limits: shared });
  }
  return caps;
}

// A replay reserves all of its turns at admission. Earlier replies may have
// spent the remaining daily allowance before the next turn is ready.
export async function replayStop(tx: Tx, id: string, versionId: string | null) {
  const deployment = await tx.deployment.findUniqueOrThrow({ where: { id } });
  if (!deployment.enabled) return 'Deployment disabled';
  if (deployment.configVersionId !== versionId) return 'Deployment version changed';
  for (const { ids, limits } of await allowances(tx, deployment)) {
    const { spentTodayUsd } = await deploymentSpend(tx, ids);
    if (limits.dailySpendUsd.lte(spentTodayUsd)) return 'Daily spend limit reached';
  }
  return null;
}

// Called inside the same serialized admission transaction as insertion of
// the replies. Conversations, including upgraded ones, own every charge once.
export async function admitDeployment(tx: Tx, d: Deployment, count: number) {
  for (const { ids, limits } of await allowances(tx, d)) await enforce(tx, ids, limits, count);
}
async function enforce(
  tx: Tx,
  ids: string[],
  { callsPerMinute, dailySpendUsd }: Limits,
  count: number,
) {
  const label = ids.length > 1 ? 'The shared allowance' : 'This deployment';
  const { spentTodayUsd } = await deploymentSpend(tx, ids);
  if (dailySpendUsd.lte(spentTodayUsd))
    fail(
      429,
      'daily_spend_reached',
      label + ' reached its daily spend limit. Try again after midnight UTC.',
    );
  if (count > callsPerMinute)
    fail(
      429,
      'calls_per_minute_reached',
      label + ' cannot accept that many messages in one minute.',
    );
  if (!count) return;
  const first = await tx.chatReply.findFirst({
    where: {
      session: { chat: { deploymentId: { in: ids } } },
      createdAt: { gt: new Date(Date.now() - 60000) },
    },
    orderBy: { createdAt: 'desc' },
    skip: callsPerMinute - count,
    select: { createdAt: true },
  });
  if (first)
    fail(429, 'calls_per_minute_reached', label + ' reached its calls per minute limit.', {
      retryAfter: Math.max(1, Math.ceil((first.createdAt.getTime() + 60000 - Date.now()) / 1000)),
    });
}
