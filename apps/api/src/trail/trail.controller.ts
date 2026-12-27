import { officialFigures } from '../judge/score-versions.js';
import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import { parseComparisonResult } from '@goblet/contracts';
import type { z } from 'zod';
import { CurrentCaller, type Caller } from '../access/caller.js';
import { Needs } from '../access/needs.js';
import { checkTarget } from '../access/access.guard.js';
import { readConfigVersions } from '../configs/config-versions.js';
import { Database } from '../database/database.js';
import { planSchema } from '../experiments/plan.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { compare, differences, effect, identity, type SourceVersion } from './differences.js';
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
    const kinds = kindSchema.options.filter((k) => (!q.kind || q.kind === k) && held[view[k]]);
    const rows = (await Promise.all(kinds.map((k) => source(this.db, projectId, k))))
      .flat()
      .filter((v) => !q.itemId || v.itemId === q.itemId);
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
      const changes = differences(from, v, !!held['answer.view']);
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
      const configs = await this.db.configVersion.findMany({
        where: { config: { projectId } },
        include: {
          config: true,
          runs: {
            select: {
              id: true,
              number: true,
              experimentId: true,
              trials: { select: { modelEntryVersionId: true }, distinct: ['modelEntryVersionId'] },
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
            (e.kind === 'model_entry' && e.itemId === v.modelEntryId) ||
            (e.kind === 'harness_build' && e.versionId === v.harnessBuildId) ||
            v.runs.some((run) => experiments?.has(run.experimentId))
          ))
            continue;
          e.usedBy.configs.push({
            configId: v.configId,
            name: v.config.name,
            number: v.number,
            versionId: v.id,
          });
          if (held['experiment.view'])
            for (const run of v.runs) {
              if (
                e.kind === 'model_entry' &&
                !run.trials.some((t) => t.modelEntryVersionId === e.versionId)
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
    return compare(a, b, !!grants(caller, projectId)['answer.view']);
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
    const versions = await readConfigVersions(this.db, { configId, config: { projectId } });
    if (!versions.length) throw new NotFoundException();
    const runs = grants(caller, projectId)['experiment.view']
      ? await this.db.run.findMany({
          where: { projectId, configVersion: { configId } },
          include: { experiment: { include: { results: true } } },
          orderBy: { number: 'desc' },
        })
      : [];
    const figures = await officialFigures(
      this.db,
      runs.map((r) => r.experiment.id),
    );
    return versions.map((v, i) => {
      const previous = versions[i + 1];
      return {
        ...v,
        differences: differences(previous && configRow(previous), configRow(v), true),
        runs: runs
          .filter((r) => r.configVersionId === v.versionId)
          .map(({ id: runId, number, experiment }) => {
            const { id, name, state, plan } = experiment;
            const results = figures.get(id)?.results ?? experiment.results;
            const role =
              planSchema.parse(plan).baselineId === v.versionId ? 'baseline' : 'compared';
            const form =
              state === 'completed' && results
                ? parseComparisonResult(
                    q['awaiting-diagnosis'] === 'left-out'
                      ? results.leftOut
                      : results.countedAsFailures,
                  )
                : null;
            return {
              runId,
              number,
              experiment: { id, name },
              ...(figures.has(id) ? { scoreVersion: figures.get(id)?.number ?? 1 } : {}),
              role,
              verdict: form?.comparisons.find((c) => c.config === v.versionId)?.verdict ?? null,
            };
          }),
      };
    });
  }
}
