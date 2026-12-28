import { BadRequestException, HttpException, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { available } from '../adapters/builds.js';
import { inspectConfig } from '../capabilities/check-config.js';
import { configSettingsSchema, profilesSchema } from '../configs/config.schema.js';
import { lockProfiles } from '../configs/lock-profiles.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import { reasonOverLimit } from '../experiment-limits/over-limit.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';

export type Tx = Prisma.TransactionClient;
export const setupSchema = z.strictObject({
  harnessBuildId: z.guid(),
  modelEntryId: z.guid(),
  settings: configSettingsSchema,
});
// Old publications used the agent fallback even before settings stored a profile choice.
export const deploymentSetup = setupSchema.extend({
  settings: configSettingsSchema.extend({
    profiles: profilesSchema.default({ mode: 'each_agents_own', versions: [] }),
  }),
});
export type Setup = z.infer<typeof setupSchema>;
export const snapshot = setupSchema.extend({
  name: z.string(),
  version: z.number().nullable(),
  slug: z.string().nullable(),
  harness: z.string(),
  model: z.string(),
  memory: z.string(),
  profileVersionId: z.string().nullable(),
  image: z.string(),
  familyId: z.string(),
  pairId: z.string().nullable(),
});
export function fail(status: number, code: string, message: string, extra: object = {}): never {
  throw new HttpException({ code, message, ...extra }, status);
}
export function missing(): never {
  return fail(404, 'not_found', 'No such item.');
}
export async function agent(tx: Tx, projectId: string, id: string) {
  if (!isId(id)) missing();
  return (await tx.agent.findUnique({ where: { id, projectId } })) ?? missing();
}
export async function current(tx: Tx, agentId: string) {
  const latest = await tx.liveConfig.findFirst({
    where: { agentId },
    orderBy: { id: 'desc' },
    select: { configVersionId: true },
  });
  if (!latest) return;
  // Installations predating the archive guard can still have an archived live config.
  return (
    await tx.configVersion.findUnique({
      where: { id: latest.configVersionId, config: { archivedAt: null } },
      select: { id: true },
    })
  )?.id;
}
export function buildReason(status: Parameters<typeof available>[0]) {
  return available(status)
    ? null
    : status?.installed
      ? 'The harness did not pass its adapter kit.'
      : 'This build is not installed.';
}
@Injectable()
export class ChatConfigs {
  constructor(@Inject(ExperimentLimitsStore) private readonly limits: ExperimentLimitsStore) {}
  async reason(tx: Tx, input: Setup) {
    return (await this.inspect(tx, input)).reason;
  }
  private async inspect(tx: Tx, input: Setup) {
    const build = await tx.harnessBuild.findUnique({
      where: { id: input.harnessBuildId },
      include: { status: true },
    });
    const locked = buildReason(build?.status ?? null);
    if (!build || locked) return { reason: locked ?? 'This build is not installed.' };
    try {
      const { reasons, modelName, versions } = await inspectConfig(tx, input);
      const reason =
        reasons[0]?.reason ??
        reasonOverLimit(await this.limits.read(tx), 'tokensPerTrial', input.settings.tokenBudget);
      if (reason) return { reason };
      return { reason: null, build, modelName, versions };
    } catch (error) {
      if (error instanceof BadRequestException) return { reason: error.message };
      throw error;
    }
  }
  async resolve(
    tx: Tx,
    projectId: string,
    agentId: string | null,
    versionId?: string,
    setup?: Setup,
    status = 422,
    deployment?: { frozen: { profileVersionId: string | null } | null },
  ) {
    const id = setup
      ? undefined
      : (versionId ?? (agentId ? await current(tx, agentId) : undefined));
    if (!id && !setup) fail(409, 'no_live_config', 'This agent has no live config.');
    const saved = id
      ? ((await tx.configVersion.findFirst({
          where: { id, config: { projectId, archivedAt: null } },
          include: { config: true },
        })) ?? missing())
      : null;
    const input =
      setup ??
      (deployment ? deploymentSetup : setupSchema).parse({
        harnessBuildId: saved?.harnessBuildId,
        modelEntryId: saved?.modelEntryId,
        settings: saved?.settings,
      });
    if (input.settings.profiles.mode === 'each_agents_own' && !agentId) {
      if (!deployment?.frozen)
        fail(
          409,
          'profile_choice_required',
          'Save a version with one profile or No profile before deploying.',
        );
      input.settings.profiles = deployment.frozen.profileVersionId
        ? { mode: 'named', profileVersionId: deployment.frozen.profileVersionId }
        : { mode: 'none' };
    }
    // Pin the same model and pair versions that passed validation.
    const checked = await this.inspect(tx, input);
    if (checked.reason !== null) fail(status, 'config_cannot_run', checked.reason);
    const {
      build,
      modelName,
      versions: { modelEntryVersionId, pairEntryId },
    } = checked;
    const { settings } = input;
    if (!agentId || setup || settings.profiles.mode !== 'each_agents_own')
      await lockProfiles(tx, projectId, settings.profiles, build, deployment?.frozen);
    const profiles = settings.profiles;
    const profileVersionId =
      profiles.mode === 'named'
        ? profiles.profileVersionId
        : profiles.mode === 'each_agents_own'
          ? (profiles.versions.find((v) => v.agentId === agentId)?.profileVersionId ?? null)
          : null;
    if (
      profileVersionId &&
      !(await tx.behaviourProfileVersion.findFirst({
        where: { id: profileVersionId, profile: { projectId, archivedAt: null } },
      }))
    )
      missing();
    return {
      configVersionId: id ?? null,
      config: {
        ...input,
        name: saved?.config.name ?? 'Unsaved',
        slug: saved?.config.slug ?? null,
        version: saved?.number ?? null,
        harness: build.name + ' ' + build.version,
        model: modelName,
        memory: settings.memoryMode,
        profileVersionId,
        image: build.image,
        familyId: modelEntryVersionId,
        pairId: pairEntryId,
      },
    };
  }
}
export function visible(value: unknown) {
  const { name, version, harness, model, memory, slug, settings, harnessBuildId, modelEntryId } =
    snapshot.parse(value);
  return { name, version, harness, model, memory, slug, settings, harnessBuildId, modelEntryId };
}

const DAYS = 7;
const DAY_MS = 86_400_000;

/** API calls to these agents on each of the last seven days, the oldest first. */
export async function callsByDay(db: Tx, agentIds: string[]) {
  const end = new Date();
  // One aggregate row per 24-hour interval, even for busy agents.
  const rows = z.array(z.object({ age: z.int(), count: z.int() })).parse(
    await db.$queryRaw`
    SELECT floor(extract(epoch FROM (${end}::timestamptz - r."createdAt")) / 86400)::int AS age,
           count(*)::int AS count
    FROM "ChatReply" r
    JOIN "ChatSession" s ON s.id=r."sessionId"
    JOIN "Chat" c ON c.id=s."chatId"
    WHERE r."agentId"=ANY(${agentIds}::uuid[]) AND c."keyId" IS NOT NULL
      AND r."createdAt" > ${new Date(end.getTime() - DAYS * DAY_MS)} AND r."createdAt" <= ${end}
    GROUP BY age`,
  );
  const days = Array.from({ length: DAYS }, () => 0);
  for (const row of rows) days[DAYS - 1 - row.age] = row.count;
  return days;
}

export async function liveUsage(db: Tx, projectId: string) {
  const agents = await db.agent.findMany({
    where: { projectId, archivedAt: null },
    select: { id: true, name: true, slug: true },
  });
  const createdAt = { gte: new Date(Date.now() - DAYS * DAY_MS) };
  return Promise.all(
    agents.map(async (a) => {
      const id = await current(db, a.id);
      const chats = await db.chat.count({
        where: { agentId: a.id, keyId: null, createdAt },
      });
      const calls = await db.chatReply.count({
        where: { agentId: a.id, createdAt, session: { chat: { keyId: { not: null } } } },
      });
      return { ...a, chats, calls, configVersionId: id ?? null };
    }),
  );
}
