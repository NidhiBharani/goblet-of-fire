import { adapterSchema } from '../capabilities/capabilities.schema.js';
import { judgeAssignments } from '../judge/judge-choice.js';
import { contentHash } from '../content-hash.js';
import { NotFoundException } from '@nestjs/common';
import { platformGrants, projectGrants, type Caller } from '../access/caller.js';
import type { Permission } from '../access/permissions.js';
import { readConfigVersions } from '../configs/config-versions.js';
import { harnessSettingsSchema, type ConfigVersionAnswer } from '../configs/config.schema.js';
import { planSchema } from '../experiments/plan.js';
import type { Prisma, TaskVersion } from '../generated/prisma/client.js';
import { describeVersion, withSaver } from '../models/versions.js';
import { partsOfTask, readContent } from '../tasks/versions.js';
import { versionContent } from '../tasks/task.schema.js';
import { comparedConfig, type SourceVersion } from './differences.js';
import type { Kind, NamedItem, Version } from './trail.schema.js';

export type Db = Prisma.TransactionClient;
export function grants(caller: Caller, projectId: string) {
  return { ...platformGrants(caller), ...projectGrants(caller, projectId) };
}
export const view: Record<Kind, Permission> = {
  config: 'config.view',
  model_config: 'config.view',
  harness_config: 'config.view',
  model_entry: 'model.view',
  harness_build: 'adapter.view',
  adapter_map: 'adapter.view',
  task: 'task.view',
  task_set: 'task.view',
  profile: 'config.view',
  skill: 'config.view',
  seed_memory: 'config.view',
  judge: 'rubric.view',
  diagnosis: 'experiment.view',
};
type Row = Pick<Version, 'savedById' | 'startedFromId' | 'number'> & {
  id: string;
  createdAt: Date;
  note: string | null;
};
function row(kind: Kind, item: NamedItem, v: Row, content: Record<string, unknown>): SourceVersion {
  return {
    kind,
    itemId: item.id,
    itemName: item.name,
    versionId: v.id,
    at: v.createdAt.toISOString(),
    number: v.number,
    startedFromId: v.startedFromId,
    savedById: v.savedById,
    reason: v.note,
    content,
  };
}
export function taskRow(item: NamedItem, v: TaskVersion) {
  return row('task', item, v, readContent(v));
}
export function configRow(v: ConfigVersionAnswer): SourceVersion {
  const { harnessBuildId, modelEntryId, settings } = v;
  return {
    ...row(
      'config',
      { id: v.configId, name: v.name },
      { ...v, id: v.versionId, createdAt: new Date(v.createdAt) },
      { harnessBuildId, modelEntryId, settings },
    ),
    config: comparedConfig(v.harness, v.model, settings),
  };
}
export async function source(db: Db, projectId: string, kind: Kind): Promise<SourceVersion[]> {
  switch (kind) {
    case 'model_config':
      return (
        await db.modelConfigVersion.findMany({
          where: { config: { projectId } },
          include: {
            config: true,
            modelEntryVersion: { include: { modelEntry: { select: { name: true } } } },
          },
        })
      ).map((v) => ({
        ...row(kind, v.config, v, {
          modelEntryVersionId: v.modelEntryVersionId,
          settings: v.settings,
        }),
        pins: {
          modelEntryVersionId: {
            name: 'Model entry',
            versions: [
              {
                id: v.modelEntryVersionId,
                label:
                  v.modelEntryVersion.modelEntry.name + ' v' + String(v.modelEntryVersion.number),
              },
            ],
          },
        },
      }));
    case 'harness_config': {
      const versions = await db.harnessConfigVersion.findMany({
        where: { config: { projectId } },
        include: { config: true, harnessBuild: { select: { name: true, version: true } } },
      });
      const [skills, seeds] = await Promise.all([
        db.skillVersion.findMany({
          where: { skill: { projectId } },
          select: { id: true, number: true, skill: { select: { name: true } } },
        }),
        db.seedMemoryVersion.findMany({
          where: { seedMemory: { projectId } },
          select: { id: true, number: true, seedMemory: { select: { name: true } } },
        }),
      ]);
      const names = new Map([
        ...skills.map((s) => [s.id, s.skill.name + ' v' + String(s.number)] as const),
        ...seeds.map((s) => [s.id, s.seedMemory.name + ' v' + String(s.number)] as const),
      ]);
      const resource = (id: string) => ({ id, label: names.get(id) ?? 'Unavailable' });
      return versions.map((v) => {
        const { skillVersionIds, seedMemoryVersionId } = harnessSettingsSchema.parse(v.settings);
        return {
          ...row(kind, v.config, v, { harnessBuildId: v.harnessBuildId, settings: v.settings }),
          pins: {
            harnessBuildId: {
              name: 'Harness build',
              versions: [
                { id: v.harnessBuildId, label: v.harnessBuild.name + ' ' + v.harnessBuild.version },
              ],
            },
            skillVersionIds: { name: 'Skills', versions: skillVersionIds.map(resource) },
            seedMemoryVersionId: {
              name: 'Seed memory',
              versions: seedMemoryVersionId ? [resource(seedMemoryVersionId)] : [],
            },
          },
        };
      });
    }
    case 'config':
      return (
        await readConfigVersions(db, { modelConfigVersionId: null, config: { projectId } })
      ).map(configRow);
    case 'task':
      return (
        await db.taskVersion.findMany({ where: { task: { projectId } }, include: { task: true } })
      ).map((v) => taskRow(v.task, v));
    case 'task_set':
      return (
        await db.taskSetVersion.findMany({ where: { set: { projectId } }, include: { set: true } })
      ).map((v) =>
        row(kind, v.set, v, {
          taskVersionIds: v.taskVersionIds,
          incompleteReviewIds: v.incompleteReviewIds,
        }),
      );
    case 'model_entry':
      return (
        await db.modelEntryVersion.findMany({ include: { ...withSaver, modelEntry: true } })
      ).map(({ modelEntry, ...v }) => row(kind, modelEntry, v, describeVersion(v).content));
    case 'adapter_map': {
      const first = new Map<string, string>();
      const entries = await db.capabilityEntry.findMany({
        where: { kind: 'adapter' },
        orderBy: { number: 'asc' },
      });
      return entries.map((v) => {
        const id = first.get(v.name) ?? v.id;
        first.set(v.name, id);
        const entry = adapterSchema.parse(v.entry);
        return row(kind, { id, name: entry.label }, v, entry);
      });
    }
    case 'harness_build': {
      const items = new Map<string, string>();
      return (
        await db.harnessBuild.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
      ).map((v) => {
        const id = items.get(v.name) ?? v.id;
        items.set(v.name, id);
        return row(kind, { id, name: v.name }, v, {
          version: v.version,
          image: v.image,
          settings: v.settings,
        });
      });
    }
    case 'profile':
      return (
        await db.behaviourProfileVersion.findMany({
          where: { profile: { projectId } },
          include: { profile: true },
        })
      ).map((v) =>
        row(kind, v.profile, v, {
          instructions: v.instructions,
          seedMemoryVersionId: v.seedMemoryVersionId,
          skillVersionIds: v.skillVersionIds,
        }),
      );
    case 'seed_memory':
      return (
        await db.seedMemoryVersion.findMany({
          where: { seedMemory: { projectId } },
          include: { seedMemory: true },
        })
      ).map((v) => row(kind, v.seedMemory, v, { text: v.text }));
    case 'skill':
      return (
        await db.skillVersion.findMany({
          where: { skill: { projectId } },
          include: { skill: true },
        })
      ).map((v) => row(kind, v.skill, v, { files: v.files }));
    case 'judge': {
      const choices = await judgeAssignments(db);
      const first = choices[0];
      if (!first) return [];
      return choices.map((v, i) =>
        row(
          kind,
          { id: first.id, name: 'Platform judge' },
          {
            ...v,
            number: i + 1,
            startedFromId: choices[i - 1]?.id ?? null,
            note: v.reason,
          },
          { modelEntryId: v.modelEntryId, model: v.modelEntry.name },
        ),
      );
    }
    case 'diagnosis': {
      const diagnoses = await db.diagnosis.findMany({
        where: { trial: { projectId } },
        include: {
          trial: { select: { taskVersion: { select: { task: { select: { name: true } } } } } },
        },
        orderBy: [{ trialId: 'asc' }, { number: 'asc' }],
      });
      const previous = new Map<string, string>();
      return diagnoses.map((d) => {
        const before = previous.get(d.trialId) ?? null;
        previous.set(d.trialId, d.id);
        return row(
          kind,
          { id: d.trialId, name: d.trial.taskVersion.task.name },
          { ...d, savedById: d.byId, startedFromId: before, createdAt: d.at },
          { cause: d.cause, source: d.source },
        );
      });
    }
  }
}
export function find(rows: SourceVersion[], id: string) {
  const v = rows.find((r) => r.versionId === id);
  if (!v) throw new NotFoundException();
  return v;
}
export function newestFirst(a: SourceVersion, b: SourceVersion) {
  return (
    (b.number ?? 0) - (a.number ?? 0) ||
    b.at.localeCompare(a.at) ||
    b.versionId.localeCompare(a.versionId)
  );
}

// Only the last attempt counts. Keep the output itself in PostgreSQL.
export async function replies(db: Db, projectId: string) {
  return db.$queryRaw<{ taskVersionId: string; endedAt: Date }[]>`
 SELECT t."taskVersionId", a."endedAt" FROM "Trial" t
 JOIN LATERAL (SELECT "endedAt", output IS NOT NULL AS saved FROM "Attempt"
 WHERE "trialId"=t.id ORDER BY number DESC LIMIT 1) a ON true
 WHERE NOT t.pilot AND t."projectId"=${projectId}::uuid AND a.saved AND a."endedAt" IS NOT NULL`;
}
/** The saved replies a judge marks: those of tasks with a rubric. */
export async function rubricReplies(
  db: Db,
  projectId: string,
  saved: Awaited<ReturnType<typeof replies>>,
) {
  const versions = await db.taskVersion.findMany({
    where: { task: { projectId } },
    select: { id: true, criteria: true, steps: { select: { criteria: true } } },
  });
  const rubrics = new Set(
    versions
      .filter((v) =>
        [...v.steps, v].some(({ criteria }) => Array.isArray(criteria) && criteria.length),
      )
      .map((v) => v.id),
  );
  return saved.filter((s) => rubrics.has(s.taskVersionId));
}

/**
 * The experiments scored by each choice of judge, by its version. A plan and a score version name
 * the model, so the version is the one in force when the plan was locked.
 */
export async function judgeUse(db: Db, projectId: string, judges: SourceVersion[]) {
  const experiments = await db.experiment.findMany({
    where: { projectId, lockedAt: { not: null } },
    select: { id: true, plan: true, lockedAt: true },
  });
  const rescored = await db.scoreVersion.findMany({
    where: { experimentId: { in: experiments.map((e) => e.id) }, judgeModelEntryId: { not: null } },
    select: { experimentId: true, judgeModelEntryId: true },
  });
  const oldestFirst = judges.toSorted((a, b) => (a.number ?? 0) - (b.number ?? 0));
  const use = new Map(judges.map((v) => [v.versionId, new Set<string>()]));
  for (const { id, plan, lockedAt } of experiments) {
    const models = new Set([
      planSchema.parse(plan).analysis.judgeModelEntryId,
      ...rescored.filter((s) => s.experimentId === id).map((s) => s.judgeModelEntryId),
    ]);
    for (const model of models) {
      const choices = oldestFirst.filter((v) => v.content.modelEntryId === model);
      const locked = lockedAt?.toISOString() ?? '';
      const inForce = choices.findLast((v) => v.at <= locked) ?? choices[0];
      if (inForce) use.get(inForce.versionId)?.add(id);
    }
  }
  return use;
}
export function replyCount(
  rows: SourceVersion[],
  saved: Awaited<ReturnType<typeof replies>>,
  target: SourceVersion,
  before?: string,
) {
  const question = (v: SourceVersion) =>
    contentHash(partsOfTask(versionContent.parse(v.content)).question);
  const ids = new Set(
    rows
      .filter(
        (r) => r.kind === 'task' && r.itemId === target.itemId && question(r) === question(target),
      )
      .map((r) => r.versionId),
  );
  return saved.filter(
    (s) => ids.has(s.taskVersionId) && (!before || s.endedAt.toISOString() <= before),
  ).length;
}
