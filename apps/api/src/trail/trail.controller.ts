import { configHistory } from './config-history.js';
import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';

import type { z } from 'zod';
import { canViewAnswers, CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { checkTarget } from '../access/access.guard.js';

import { Database } from '../database/database.js';

import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import {
  configChanges,
  compare,
  differences,
  effect,
  identity,
  type SourceVersion,
} from './differences.js';
import {
  configRow,
  find,
  grants,
  judgeUse,
  newestFirst,
  replies,
  replyCount,
  rubricReplies,
  source,
  view,
} from './sources.js';
import {
  comparisonQuery,
  kindSchema,
  partSchema,
  runQuery,
  trailQuery,
  type Comparison,
  type ConfigHistory,
  type Trail,
  type TrailEntry,
} from './trail.schema.js';

const pageSize = 50;
@Controller('projects/:projectId')
export class TrailController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get('trail')
  @Needs('project.view', projectInAddress)
  async list(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Query({ schema: trailQuery }) q: z.infer<typeof trailQuery>,
  ): Promise<Trail> {
    const held = grants(caller, projectId);
    const kinds = kindSchema.options.filter(
      (k) => held[view[k]] && (q.kind ? q.kind === k : k !== 'config' && k !== 'profile'),
    );
    // When filtering by a dependency, its saved consumers still belong in "Used by".
    const sources = new Set(kinds);
    if (held['config.view'] && kinds.includes('model_entry')) sources.add('model_config');
    if (
      held['config.view'] &&
      kinds.some((k) => ['harness_build', 'skill', 'seed_memory'].includes(k))
    )
      sources.add('harness_config');
    const all = (await Promise.all([...sources].map((k) => source(this.db, projectId, k)))).flat();
    const rows = all.filter((v) => kinds.includes(v.kind) && (!q.itemId || v.itemId === q.itemId));
    const authors = await this.db.account.findMany({
      where: { id: { in: rows.flatMap((v) => (v.savedById ? [v.savedById] : [])) } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const previous = new Map<string, SourceVersion>();
    const entries: TrailEntry[] = [];
    const saved =
      kinds.includes('task') || kinds.includes('judge') ? await replies(this.db, projectId) : [];
    const judged = kinds.includes('judge') ? await rubricReplies(this.db, projectId, saved) : [];
    const rescorable = (v: SourceVersion) => {
      if (v.kind === 'task') return replyCount(rows, saved, v, v.at);
      if (v.kind === 'judge') return judged.filter((s) => s.endedAt.toISOString() <= v.at).length;
      return 0;
    };
    for (const v of rows.sort(newestFirst).reverse()) {
      const key = v.kind + v.itemId;
      const from = previous.get(key);
      previous.set(key, v);
      if (q.by && q.by !== (v.savedById ?? 'platform')) continue;
      const changes = differences(from, v, canViewAnswers(caller, projectId));
      entries.push({
        ...identity(v),
        by: authors.find((a) => a.id === v.savedById) ?? null,
        differences: changes,
        effect: effect(v.kind, from ? changes : [], rescorable(v)),
        usedBy: { configs: [], runs: [] },
      });
    }
    const countByPart = Object.fromEntries(
      partSchema.options.map((part) => [
        part,
        entries.filter((e) => e.differences.some((d) => d.part === part)).length,
      ]),
    );
    const matches = entries
      .filter((e) => !q.changed || e.differences.some((d) => d.part === q.changed))
      .sort((a, b) => b.at.localeCompare(a.at) || b.versionId.localeCompare(a.versionId));
    const start = q.cursor ? matches.findIndex((v) => v.versionId === q.cursor) + 1 : 0;
    if (q.cursor && !start) throw new NotFoundException();
    const page = matches.slice(start, start + pageSize);
    if (held['config.view']) {
      const displayed = new Map(page.map((e) => [e.versionId, e]));
      for (const v of all) {
        if (!v.pins || !v.number || (v.kind !== 'model_config' && v.kind !== 'harness_config'))
          continue;
        for (const { versions } of Object.values(v.pins))
          for (const { id } of versions)
            displayed.get(id)?.usedBy.configs.push({
              kind: v.kind,
              configId: v.itemId,
              name: v.itemName,
              versionId: v.versionId,
              number: v.number,
            });
      }
    }
    if (held['config.view'] && held['experiment.view']) {
      const configs = await this.db.configVersion.findMany({
        where: { config: { projectId }, runs: { some: {} } },
        select: {
          config: { select: { name: true } },
          id: true,
          configId: true,
          number: true,
          modelConfigVersionId: true,
          harnessConfigVersionId: true,
          modelEntryId: true,
          harnessBuildId: true,
          runs: {
            select: {
              id: true,
              number: true,
              experimentId: true,
              trials: {
                select: { modelEntryVersionId: true, adapterEntryId: true },
                distinct: ['modelEntryVersionId', 'adapterEntryId'],
              },
            },
          },
        },
      });
      const judges = rows.filter((v) => v.kind === 'judge');
      const scored = judges.length ? await judgeUse(this.db, projectId, judges) : null;
      for (const e of page) {
        const experiments = e.kind === 'judge' ? scored?.get(e.versionId) : null;
        for (const v of configs) {
          if (!(
            (e.kind === 'adapter_map' &&
              v.runs.some((run) => run.trials.some((t) => t.adapterEntryId === e.versionId))) ||
            (e.kind === 'model_config' && e.versionId === v.modelConfigVersionId) ||
            (e.kind === 'harness_config' && e.versionId === v.harnessConfigVersionId) ||
            (e.kind === 'model_entry' && e.itemId === v.modelEntryId) ||
            (e.kind === 'harness_build' && e.versionId === v.harnessBuildId) ||
            v.runs.some((run) => experiments?.has(run.experimentId))
          ))
            continue;
          if (e.kind === 'judge' && !v.modelConfigVersionId)
            e.usedBy.configs.push({
              kind: 'config',
              configId: v.configId,
              name: v.config.name,
              number: v.number,
              versionId: v.id,
            });
          for (const run of v.runs) {
            if (
              e.kind === 'model_entry' &&
              !run.trials.some((t) => t.modelEntryVersionId === e.versionId)
            )
              continue;
            if (
              e.kind === 'adapter_map' &&
              !run.trials.some((t) => t.adapterEntryId === e.versionId)
            )
              continue;
            if (experiments && !experiments.has(run.experimentId)) continue;
            e.usedBy.runs.push({
              runId: run.id,
              number: run.number,
              experimentId: run.experimentId,
            });
          }
        }
      }
    }
    return {
      entries: page,
      total: matches.length,
      authors,
      countByPart,
      cursor: start + pageSize < matches.length ? (page.at(-1)?.versionId ?? null) : null,
    };
  }
  @Get('versions/compare')
  @Needs('project.view', projectInAddress)
  async compare(
    @Param('projectId') projectId: string,
    @CurrentCaller() caller: Caller,
    @Query({ schema: comparisonQuery }) q: z.infer<typeof comparisonQuery>,
  ): Promise<Comparison> {
    checkTarget(caller, view[q.kind], { projectId });
    const rows = await source(this.db, projectId, q.kind);
    const a = find(rows, q.a),
      b = find(rows, q.b);
    if (a.itemId !== b.itemId)
      throw new BadRequestException('Choose two versions of the same item.');
    return compare(a, b, canViewAnswers(caller, projectId));
  }
  @Get('configs/:configId/versions')
  @Needs('config.view', projectInAddress)
  async configs(
    @Param('projectId') projectId: string,
    @Param('configId') configId: string,
    @CurrentCaller() caller: Caller,
    @Query({ schema: runQuery }) q: z.infer<typeof runQuery>,
  ): Promise<ConfigHistory[]> {
    if (!isId(configId)) throw new NotFoundException();
    const { entries } = await configHistory(
      this.db,
      projectId,
      !!grants(caller, projectId)['experiment.view'],
      q,
      configId,
    );
    if (!entries.length) throw new NotFoundException();
    return entries.map(({ version, changes, runs }) => ({
      ...version,
      runs,
      differences: changes
        ? configChanges(changes)
        : differences(undefined, configRow(version), true),
    }));
  }
}
