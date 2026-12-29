import { z } from 'zod';
import { chatCalls } from '../experiments/priced-calls.js';
import { Prisma, type Deployment, type DeploymentChannel } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { type ChatConfigs, deploymentSetup, fail, missing, type Tx } from './config.js';

// Only the choice for this publication can stand in for old profile mappings.
export function deployedProfile(
  version: { settings: unknown } | null,
  configVersionId: string | null,
  legacyProfiles: { configVersionId: string; profileVersionId: string | null }[],
) {
  const profiles = version ? deploymentSetup.shape.settings.parse(version.settings).profiles : null;
  const frozen =
    profiles?.mode === 'each_agents_own'
      ? legacyProfiles.find((p) => p.configVersionId === configVersionId)
      : null;
  return {
    profileVersionId:
      profiles?.mode === 'named' ? profiles.profileVersionId : (frozen?.profileVersionId ?? null),
    unresolved: profiles?.mode === 'each_agents_own' && !frozen,
  };
}

export const deploymentProfileSelection = {
  configVersion: { select: { settings: true } },
  legacyProfiles: { select: { configVersionId: true, profileVersionId: true } },
} as const;

export async function servingProfile(tx: Tx, projectId: string, profileId: string) {
  const versions = await tx.behaviourProfileVersion.findMany({
    where: { profileId },
    select: { id: true },
  });
  const ids = new Set(versions.map((v) => v.id));
  const live = await tx.deployment.findMany({
    where: { projectId, enabled: true },
    select: { name: true, configVersionId: true, ...deploymentProfileSelection },
  });
  return live.find((d) => {
    const { profileVersionId } = deployedProfile(
      d.configVersion,
      d.configVersionId,
      d.legacyProfiles,
    );
    return profileVersionId && ids.has(profileVersionId);
  });
}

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
  return configs.resolve(tx, d.projectId, configVersionId, frozen);
}

// Count charges once per deployment. The shared allowance is a second ceiling
// on the same charges, never a separate bill.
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
  const byDeployment = new Map(charges.map((c) => [c.deploymentId, c]));
  return (group: string[]) => {
    let spent = new Prisma.Decimal(0);
    let unknownReplies = 0;
    for (const id of group) {
      const charge = byDeployment.get(id);
      if (charge) {
        spent = spent.plus(charge.spentTodayUsd);
        unknownReplies += charge.unknownReplies;
      }
    }
    return { spentTodayUsd: spent.toNumber(), unknownReplies };
  };
}

// The old publication shared a spending budget. Rate windows belong to individual deployments.
async function exhaustedAllowance(tx: Tx, d: Deployment) {
  const shared = d.legacyAgentId
    ? await tx.apiLimits.findUniqueOrThrow({
        where: { agentId: d.legacyAgentId },
        select: { dailySpendUsd: true, deployments: { select: { id: true } } },
      })
    : null;
  const ids = shared?.deployments.map((item) => item.id) ?? [d.id];
  const charges = await deploymentCharges(tx, ids);
  if (d.dailySpendUsd.lte(charges([d.id]).spentTodayUsd)) return 'This deployment';
  if (shared?.dailySpendUsd.lte(charges(ids).spentTodayUsd)) return 'The shared allowance';
  return null;
}

// A replay reserves all of its turns at admission. Earlier replies may have
// spent the remaining daily allowance before the next turn is ready.
export async function replayStop(tx: Tx, id: string, versionId: string | null) {
  const deployment = await tx.deployment.findUniqueOrThrow({ where: { id } });
  if (!deployment.enabled) return 'Deployment disabled';
  if (deployment.configVersionId !== versionId) return 'Deployment version changed';
  if (await exhaustedAllowance(tx, deployment)) return 'Daily spend limit reached';
  return null;
}

// Called inside the same serialized admission transaction as insertion of
// the replies. Conversations, including upgraded ones, own every charge once.
export async function admitDeployment(tx: Tx, d: Deployment, count: number) {
  const label = await exhaustedAllowance(tx, d);
  if (label)
    fail(
      429,
      'daily_spend_reached',
      label + ' reached its daily spend limit. Try again after midnight UTC.',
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
