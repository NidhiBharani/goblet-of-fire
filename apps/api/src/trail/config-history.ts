import { parseComparisonResult } from '@goblet/contracts';
import type { z } from 'zod';
import { compareConfigs } from '../configs/config-difference.js';
import { readConfigVersions } from '../configs/config-versions.js';
import { planSchema } from '../experiments/plan.js';
import type { Prisma } from '../generated/prisma/client.js';
import { officialFigures } from '../judge/score-versions.js';
import type { ConfigHistory, runQuery } from './trail.schema.js';

/** Coverage and version history share the same runs, official score and previous version. */
export async function configHistory(
  db: Prisma.TransactionClient,
  projectId: string,
  visible: boolean,
  query: z.infer<typeof runQuery>,
  configId?: string,
) {
  const filter = { modelConfigVersionId: null, ...(configId ? { configId } : {}) };
  const [versions, experiments] = await Promise.all([
    readConfigVersions(db, { ...filter, config: { projectId } }),
    visible
      ? db.experiment.findMany({
          where: { projectId, runs: { some: { configVersion: filter } } },
          select: {
            id: true,
            name: true,
            state: true,
            plan: true,
            results: true,
            runs: {
              where: { configVersion: filter },
              select: { id: true, number: true, configVersionId: true },
            },
          },
        })
      : [],
  ]);
  const figures = await officialFigures(
    db,
    experiments.map((e) => e.id),
  );
  const byVersion = new Map<string, ConfigHistory['runs']>();
  let awaitingDiagnosis = 0;
  for (const experiment of experiments) {
    const { id, name, state, plan, runs } = experiment;
    const official = figures.get(id);
    const results = official?.results ?? experiment.results;
    const { baselineId } = planSchema.parse(plan);
    const verdicts = new Map<string, ConfigHistory['runs'][number]['verdict']>();
    if (state === 'completed' && results) {
      awaitingDiagnosis += results.awaitingDiagnosis;
      const form = parseComparisonResult(
        query['awaiting-diagnosis'] === 'left-out' ? results.leftOut : results.countedAsFailures,
      );
      for (const c of form.comparisons) verdicts.set(c.config, c.verdict);
    }
    for (const run of runs) {
      const list = byVersion.get(run.configVersionId) ?? [];
      list.push({
        runId: run.id,
        number: run.number,
        experiment: { id, name },
        ...(official ? { scoreVersion: official.number } : {}),
        role: baselineId === run.configVersionId ? 'baseline' : 'compared',
        verdict: verdicts.get(run.configVersionId) ?? null,
      });
      byVersion.set(run.configVersionId, list);
    }
  }
  return {
    awaitingDiagnosis,
    entries: versions.map((version, i) => {
      const previous = versions[i + 1];
      const changes =
        previous?.configId === version.configId
          ? compareConfigs(previous, version).differences
          : null;
      const runs = (byVersion.get(version.versionId) ?? []).sort((a, b) => b.number - a.number);
      return { version, changes, runs };
    }),
  };
}
