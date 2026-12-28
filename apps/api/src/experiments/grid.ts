import type { Caller } from '../access/caller.js';
import { requireDraftOwner } from './matrix.js';
import { registryPrices } from './registry-prices.js';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { available } from '../adapters/builds.js';
import { checkConfig, refuseInvalid } from '../capabilities/check-config.js';
import { configSettingsSchema, profilesSchema } from '../configs/config.schema.js';
import { storeLockedConfig, versionContent } from '../configs/create-config.js';
import { lockProfiles } from '../configs/lock-profiles.js';
import { toJson } from '../database/to-json.js';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
import { reasonOverLimit } from '../experiment-limits/over-limit.js';
import type { Prisma } from '../generated/prisma/client.js';
import { currentJudge } from '../judge/judge-choice.js';
import { estimatePlan } from './estimate.js';
import { noSuchExperiment } from './no-such-experiment.js';
import type { Composition, Grid, GridAnswer } from './options.schema.js';
import { editablePlan, planSchema } from './plan.js';
import { readTrialAverages } from './trial-averages.js';

type Db = Prisma.TransactionClient;

export async function prepareConfig(
  db: Db,
  projectId: string,
  selection: Composition,
  limits: LimitsInForce,
) {
  const { harnessBuildId, modelEntryId, settings } = selection;
  const harnessBuild = await db.harnessBuild.findUnique({
    where: { id: harnessBuildId },
    include: { status: true },
  });
  if (!harnessBuild || !available(harnessBuild.status))
    throw new BadRequestException('Harness build missing or disabled.');
  const modelEntry = await db.modelEntry.findUnique({
    where: { id: modelEntryId },
  });
  if (!modelEntry) throw new BadRequestException('Model entry missing.');
  const over = reasonOverLimit(limits, 'tokensPerTrial', settings.tokenBudget);
  if (over) throw new BadRequestException(over);
  await lockProfiles(db, projectId, settings.profiles, harnessBuild);
  refuseInvalid(await checkConfig(db, selection));
  const version = { harnessBuild, modelEntry, settings, note: 'Created from experiment settings.' };
  const { contentHash } = versionContent(version);
  const existing = await db.configVersion.findFirst({
    where: { contentHash, modelConfigVersionId: null, config: { projectId, archivedAt: null } },
    orderBy: { id: 'asc' },
  });
  return {
    contentHash,
    modelEntry,
    async use(ownerId?: string) {
      if (existing) return existing.id;
      if (!ownerId) return null;
      const config = await storeLockedConfig(db, {
        ...version,
        projectId,
        createdById: ownerId,
        savedById: ownerId,
        name: `${harnessBuild.name} / ${modelEntry.name} ${contentHash.slice(0, 8)}`,
      });
      return (await db.configVersion.findFirstOrThrow({ where: { configId: config.id } })).id;
    },
  };
}

export function problem(error: unknown) {
  if (!(error instanceof BadRequestException)) throw error;
  return error.message;
}

function* product(
  entries: [string, unknown[]][],
  settings: Record<string, unknown>,
): Generator<Record<string, unknown>> {
  const [first, ...rest] = entries;
  if (!first) {
    yield settings;
    return;
  }
  const [key, values] = first;
  for (const value of values) yield* product(rest, { ...settings, [key]: value });
}

export async function buildGrid(
  db: Db,
  projectId: string,
  id: string,
  grid: Grid,
  limits: LimitsInForce,
  caller: Caller,
  apply: boolean,
): Promise<GridAnswer> {
  const ownerId = apply ? caller.id : undefined;
  if (ownerId) await db.$executeRaw`SELECT 1 FROM "Experiment" WHERE id=${id}::uuid FOR UPDATE`;
  const draft = await db.experiment.findUnique({ where: { id, projectId } });
  if (!draft) throw noSuchExperiment();
  requireDraftOwner(caller, draft.ownerId);
  if (draft.state !== 'draft') throw new ConflictException('Only a draft can use a grid.');
  const base = await db.configVersion.findUnique({
    where: {
      id: grid.baselineId,
      modelConfigVersionId: null,
      config: { projectId, archivedAt: null },
    },
    include: { harnessBuild: true },
  });
  if (!base) throw new BadRequestException('Choose a baseline in this project.');
  const settings = configSettingsSchema.parse(base.settings);
  await lockProfiles(db, projectId, settings.profiles, base.harnessBuild);
  refuseInvalid(await checkConfig(db, { ...base, settings }));
  const plan = editablePlan(planSchema.parse(draft.plan));
  if (plan.matrix) throw new BadRequestException('Change these choices in the matrix.');
  delete plan.comparisons;
  plan.baselineId = base.id;
  plan.compared = [];
  plan.presets = [];
  const versions = [{ versionId: base.id, modelEntryId: base.modelEntryId }];
  const configs: GridAnswer['configs'] = [];
  const leftOut: GridAnswer['leftOut'] = [];
  const seen = new Set<string>();
  const profileIds = (grid.settings.profiles ?? []).flatMap((value) => {
    const choice = profilesSchema.safeParse(value).data;
    return choice?.mode === 'named' ? [choice.profileVersionId] : [];
  });
  const named = profileIds.length
    ? await db.behaviourProfileVersion.findMany({
        where: { id: { in: profileIds }, profile: { projectId } },
        select: { id: true, number: true, profile: { select: { name: true } } },
      })
    : [];
  const labels = new Map(named.map((p) => [p.id, p.profile.name + ' v' + String(p.number)]));
  plan.prices = await registryPrices(db, plan.prices);
  for (const harnessBuildId of new Set(grid.harnessBuildIds))
    for (const modelEntryId of new Set(grid.modelEntryIds)) {
      for (const raw of product(Object.entries(grid.settings), settings)) {
        const composition = { harnessBuildId, modelEntryId, settings: raw };
        const parsed = configSettingsSchema.safeParse(raw);
        if (!parsed.success) {
          leftOut.push({ composition, reason: parsed.error.message });
          continue;
        }
        const selected = { ...composition, settings: parsed.data };
        let ready;
        try {
          ready = await prepareConfig(db, projectId, selected, limits);
        } catch (error) {
          leftOut.push({ composition, reason: problem(error) });
          continue;
        }
        const { contentHash, modelEntry } = ready;
        if (
          contentHash === base.contentHash ||
          (harnessBuildId === base.harnessBuildId &&
            modelEntryId === base.modelEntryId &&
            JSON.stringify(selected.settings) === JSON.stringify(settings))
        ) {
          leftOut.push({ composition, reason: 'Equal to the baseline.' });
          continue;
        }
        if (seen.has(contentHash)) continue;
        seen.add(contentHash);
        const configVersionId = await ready.use(ownerId);
        configs.push({ composition: selected, configVersionId });
        const versionId = configVersionId ?? contentHash;
        versions.push({ versionId, modelEntryId });
        const choice = selected.settings.profiles;
        const profile =
          choice.mode === 'named' ? labels.get(choice.profileVersionId) : 'No profile';
        const label =
          grid.settings.profiles && profile ? profile + ' · ' + modelEntry.name : modelEntry.name;
        plan.compared.push({
          configVersionId: versionId,
          label: `${String(configs.length)}. ${label}`.slice(0, 80),
        });
      }
    }
  const tasks = await db.taskVersion.findMany({
    where: { id: { in: plan.tasks.map((t) => t.taskVersionId) } },
    select: { id: true, criteria: true },
  });
  const estimate = estimatePlan(plan, versions, await readTrialAverages(db, projectId), {
    tasks: tasks.map((t) => ({
      versionId: t.id,
      hasRubric: Array.isArray(t.criteria) && !!t.criteria.length,
    })),
    limits,
    defaultJudgeId: (await currentJudge(db))?.modelEntryId,
  });
  if (ownerId)
    await db.experiment.update({
      where: { id },
      data: { plan: toJson(planSchema.parse(plan)), variable: null },
    });
  return { configs, leftOut, estimate, trials: estimate.configs.reduce((n, c) => n + c.trials, 0) };
}
