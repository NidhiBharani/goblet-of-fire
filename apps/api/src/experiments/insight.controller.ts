import { experimentInAddress } from './experiments.controller.js';
import { Controller, Get, Inject, NotFoundException, Param, Query } from '@nestjs/common';
import type { z } from 'zod';
import { Needs } from '../access/needs.js';
import { Database } from '../database/database.js';
import { isId } from '../is-id.js';
import { projectInAddress } from '../projects/projects.controller.js';
import { readRunOrder } from './experiment-trials.js';
import { planSchema } from './plan.js';
import { trialPairQuery, type LowSignalTasks, type TrialPair } from './insight.schema.js';

@Controller('projects/:projectId')
export class InsightController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get('experiments/:experimentId/low-signal-tasks')
  @Needs('experiment.view', experimentInAddress)
  one(@Param('projectId') projectId: string, @Param('experimentId') id: string) {
    if (!isId(id)) throw new NotFoundException();
    return this.lowSignal(projectId, id);
  }
  @Get('low-signal-tasks')
  @Needs('experiment.view', projectInAddress)
  all(@Param('projectId') projectId: string) {
    return this.lowSignal(projectId);
  }
  private async lowSignal(projectId: string, id?: string): Promise<LowSignalTasks> {
    const experiments = await this.db.experiment.findMany({
      where: { projectId, ...(id ? { id } : { state: 'completed', archivedAt: null }) },
      select: {
        id: true,
        state: true,
        plan: true,
        lockedAt: true,
        runEvents: { where: { type: 'completed' }, select: { at: true }, take: 1 },
      },
    });
    if (id && !experiments.length) throw new NotFoundException();
    const tasks = await this.db.taskVersion.findMany({
      where: {
        task: {
          projectId,
          ...(id ? {} : { archivedAt: null, taskSet: { archivedAt: null } }),
        },
      },
      select: { id: true, task: { select: { id: true, name: true } } },
    });
    const names = new Map(tasks.map((v) => [v.id, v.task]));
    const seen = new Set<string>();
    const result: LowSignalTasks = [];
    const ended = (e: (typeof experiments)[number]) =>
      (e.runEvents[0]?.at ?? e.lockedAt)?.getTime() ?? 0;
    for (const e of experiments.sort((a, b) => ended(b) - ended(a))) {
      if (e.state !== 'completed') continue;
      const plan = planSchema.parse(e.plan);
      const rows = Object.groupBy(
        await readRunOrder(this.db, e.id, {}, plan),
        (t) => t.taskVersionId,
      );
      for (const { taskVersionId } of plan.tasks) {
        const task = names.get(taskVersionId);
        if (!task || seen.has(task.id)) continue;
        seen.add(task.id);
        const trials = rows[taskVersionId] ?? [];
        const scored = trials.filter((t) => t.countsAs === 'passed' || t.countsAs === 'failed');
        const always = scored[0]?.countsAs;
        if (!always || always === 'not-scored' || scored.some((t) => t.countsAs !== always))
          continue;
        if (
          [plan.baselineId, ...plan.compared.map((c) => c.configVersionId)].some((config) => {
            const inConfig = trials.filter((t) => t.configVersionId === config);
            return scored.filter((t) => t.configVersionId === config).length * 2 <= inConfig.length;
          })
        )
          continue;
        result.push({
          taskId: task.id,
          taskVersionId,
          name: task.name,
          always,
          scoredTrials: scored.length,
          experimentId: e.id,
        });
      }
    }
    return result;
  }

  @Get('experiments/:experimentId/tasks/:taskVersionId/trial-pair')
  @Needs('experiment.view', experimentInAddress)
  async pair(
    @Param() p: { projectId: string; experimentId: string; taskVersionId: string },
    @Query({ schema: trialPairQuery }) q: z.infer<typeof trialPairQuery>,
  ): Promise<TrialPair> {
    const { projectId, experimentId: id, taskVersionId } = p;
    if (!isId(id) || !isId(taskVersionId)) throw new NotFoundException();
    const e = await this.db.experiment.findFirst({ where: { id, projectId, state: 'completed' } });
    if (!e) throw new NotFoundException();
    const plan = planSchema.parse(e.plan);
    const referenceId = q.referenceId ?? plan.baselineId;
    const ids = new Set([plan.baselineId, ...plan.compared.map((one) => one.configVersionId)]);
    if (
      !referenceId ||
      referenceId === q.configVersionId ||
      !ids.has(referenceId) ||
      !ids.has(q.configVersionId)
    )
      throw new NotFoundException();
    const rows = await readRunOrder(this.db, id, { task: taskVersionId }, plan);
    const forConfig = (config: string | null) =>
      rows.filter(
        (t) => t.taskVersionId === taskVersionId && t.configVersionId === config && t.result,
      );
    const baseline = forConfig(referenceId),
      other = forConfig(q.configVersionId);
    const a = baseline[0],
      b = other[0];
    if (!a || !b) throw new NotFoundException();
    for (const key of ['countsAs', 'result'] as const) {
      const right = other.find((t) => t[key] !== a[key]);
      if (right) return { left: a.id, right: right.id };
      const left = baseline.find((t) => t[key] !== b[key]);
      if (left) return { left: left.id, right: b.id };
    }
    return { left: a.id, right: b.id };
  }
}
