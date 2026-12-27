import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { readHarnessBuilds, readModelEntries } from '../configs/config-parts.js';
import { readConfigVersions } from '../configs/config-versions.js';
import { saveConfigChanges } from '../configs/save-config-changes.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import { isId } from '../is-id.js';
import type {
  Draft,
  ExperimentAnswer,
  ExperimentSummary,
  NewExperiment,
} from './experiment.schema.js';
import { checkConfigChanges } from './check-config-changes.js';
import { checkPlan } from './check-plan.js';
import { emptyPlan, planSchema, type Plan } from './plan.js';
import { variableOf } from './presets.js';
import { reviewPlan, type PlanParts } from './review-plan.js';

const summary = {
  id: true,
  name: true,
  state: true,
  variable: true,
  owner: { select: { id: true, name: true } },
} as const;

@Injectable()
export class Experiments {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ExperimentLimitsStore) private readonly limits: ExperimentLimitsStore,
  ) {}

  async list(projectId: string): Promise<ExperimentSummary[]> {
    return this.database.experiment.findMany({
      where: { projectId },
      select: summary,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  /** Makes a draft, which costs nothing. */
  async create(
    projectId: string,
    { name }: NewExperiment,
    ownerId: string,
  ): Promise<{ id: string }> {
    return this.database.experiment.create({
      data: { projectId, name, ownerId, plan: toJson(emptyPlan) },
      select: { id: true },
    });
  }

  async read(projectId: string, id: string): Promise<ExperimentAnswer> {
    const experiment = isId(id)
      ? await this.database.experiment.findUnique({
          where: { id, projectId },
          select: { ...summary, plan: true },
        })
      : null;
    if (!experiment) throw noSuchExperiment();
    const plan = planSchema.parse(experiment.plan);
    return { ...experiment, plan, review: reviewPlan(plan, await this.readParts(projectId, plan)) };
  }

  private async readParts(projectId: string, { tasks }: Plan): Promise<PlanParts> {
    const [configVersions, harnessBuilds, modelEntries, agents, storedTasks] = await Promise.all([
      readConfigVersions(this.database, { config: { projectId } }),
      readHarnessBuilds(this.database),
      readModelEntries(this.database),
      this.database.agent.findMany({
        where: { projectId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.database.task.findMany({
        where: { projectId },
        select: {
          agentId: true,
          measures: true,
          versions: { select: { id: true }, orderBy: { number: 'desc' } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const planned = new Set(tasks.map(({ taskVersionId }) => taskVersionId));
    return {
      configVersions,
      harnessBuilds,
      modelEntries,
      agents,
      tasks: storedTasks.flatMap(({ agentId, measures, versions }) => {
        const version = versions.find(({ id }) => planned.has(id)) ?? versions[0];
        return version
          ? [{ versionId: version.id, agent: { id: agentId }, tags: { measures } }]
          : [];
      }),
    };
  }

  /**
   * Puts a new name and plan in place of a draft's own. A changed config gets its next version,
   * which the plan then names. When anything is refused, nothing is saved.
   */
  async save(
    projectId: string,
    id: string,
    { name, plan, configChanges }: Draft,
  ): Promise<ExperimentAnswer> {
    if (!isId(id)) throw noSuchExperiment();
    await checkPlan(this.database, projectId, plan);
    await checkConfigChanges(this.database, plan, configChanges, await this.limits.read());
    await this.database.$transaction(async (transaction) => {
      const madeFrom = await saveConfigChanges(transaction, configChanges);
      const { count } = await transaction.experiment.updateMany({
        where: { id, projectId, state: 'draft' },
        data: {
          name,
          plan: toJson(withVersions(plan, madeFrom)),
          variable: variableOf(plan.presets),
        },
      });
      if (count === 0) throw noSuchExperiment();
    });
    return this.read(projectId, id);
  }
}

function noSuchExperiment(): NotFoundException {
  return new NotFoundException('This project has no such experiment.');
}

/** The plan with each config version that a new one was made from replaced by it. */
function withVersions(plan: Plan, madeFrom: Map<string, string>): Plan {
  const current = (id: string) => madeFrom.get(id) ?? id;
  return {
    ...plan,
    baselineId: plan.baselineId === null ? null : current(plan.baselineId),
    compared: plan.compared.map((one) => ({
      ...one,
      configVersionId: current(one.configVersionId),
    })),
  };
}
