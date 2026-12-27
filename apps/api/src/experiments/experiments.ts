import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { parseComparisonResult } from '@goblet/contracts';
import { readConfigVersions } from '../configs/config-versions.js';
import { saveConfigChanges } from '../configs/save-config-changes.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { SETTINGS, type Settings } from '../settings.js';
import { reasonTooWide } from '../tasks/widest-policy.js';
import {
  LARGEST_SEED,
  type Draft,
  type ExperimentAnswer,
  type ExperimentSummary,
  type ExperimentTrial,
  type NewExperiment,
  type Start,
} from './experiment.schema.js';
import { checkConfigChanges } from './check-config-changes.js';
import { checkPlan } from './check-plan.js';
import { countTrials, readRunOrder } from './experiment-trials.js';
import { lockPlan } from './lock-plan.js';
import { emptyPlan, planSchema, type Plan } from './plan.js';
import {
  readStoredCalibration,
  type StatisticalCalibrationAnswer,
} from './statistical-calibration.schema.js';
import { endedStates, readComparisonRequest } from './comparison-request.js';
import { workOutResults } from './work-out-results.js';
import { taskGroups } from './task-groups.js';
import { readTaskResults } from './task-results.js';
import type {
  ExploratoryPair,
  ExploratoryResults,
  Results,
  TaskResults,
} from './results.schema.js';
import { describeComparison, reviewPlan, type PlanParts, type PlanReview } from './review-plan.js';

/** Writing more at once would keep the person who starts it waiting for too long. */
const MOST_TRIALS = 20_000;
const START_LIMIT_MS = 60_000;

const summary = {
  id: true,
  name: true,
  state: true,
  owner: { select: { id: true, name: true } },
} as const;

@Injectable()
export class Experiments {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ExperimentLimitsStore) private readonly limits: ExperimentLimitsStore,
    @Inject(SETTINGS) private readonly settings: Settings,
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
    if (!isId(id)) throw noSuchExperiment();
    // The state and the counts are several queries, and must be of one moment.
    return this.database.$transaction(
      async (transaction) => {
        const experiment = await transaction.experiment.findUnique({
          where: { id, projectId },
          select: {
            ...summary,
            plan: true,
            lockedAt: true,
            plannedComparisons: true,
            seed: true,
            runs: {
              select: { number: true, configVersionId: true },
              orderBy: { number: 'asc' },
            },
          },
        });
        if (!experiment) throw noSuchExperiment();
        const { lockedAt, plannedComparisons, seed, runs, ...rest } = experiment;
        const plan = planSchema.parse(experiment.plan);
        const lock =
          lockedAt === null || plannedComparisons === null || seed === null
            ? null
            : {
                at: lockedAt.toISOString(),
                plannedComparisons,
                seed,
                runs,
                groups: (await taskGroups(transaction, plan)).counts,
                trials: await countTrials(transaction, id),
              };
        return { ...rest, plan, review: await this.review(transaction, plan), lock };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async readTrials(projectId: string, id: string): Promise<ExperimentTrial[]> {
    const experiment = isId(id)
      ? await this.database.experiment.findUnique({
          where: { id, projectId },
          select: { id: true },
        })
      : null;
    if (!experiment) throw noSuchExperiment();
    return readRunOrder(this.database, id);
  }

  /** The stored results of an experiment. The orchestrator has them worked out once it is completed. */
  async readResults(projectId: string, id: string): Promise<Results> {
    const experiment = isId(id)
      ? await this.database.experiment.findUnique({
          where: { id, projectId },
          select: { state: true, results: { omit: { experimentId: true } } },
        })
      : null;
    if (!experiment) throw noSuchExperiment();
    const { state, results } = experiment;
    if (!endedStates.includes(state)) return { state: 'trials not ended' };
    if (!results) return { state: 'being worked out' };
    return {
      state: 'worked out',
      awaitingDiagnosis: results.awaitingDiagnosis,
      countedAsFailures: parseComparisonResult(results.countedAsFailures),
      leftOut: parseComparisonResult(results.leftOut),
    };
  }

  private async completedPlan(projectId: string, id: string): Promise<Plan> {
    const experiment = isId(id)
      ? await this.database.experiment.findUnique({
          where: { id, projectId },
          select: { state: true, plan: true },
        })
      : null;
    if (!experiment) throw noSuchExperiment();
    if (experiment.state !== 'completed') {
      throw new ConflictException('These results are available once the experiment is completed.');
    }
    return planSchema.parse(experiment.plan);
  }

  async taskResults(projectId: string, id: string): Promise<TaskResults> {
    const plan = await this.completedPlan(projectId, id);
    return readTaskResults(this.database, id, plan);
  }

  async explore(projectId: string, id: string, pair: ExploratoryPair): Promise<ExploratoryResults> {
    const plan = await this.completedPlan(projectId, id);
    // Every pair involving the original baseline was already planned, in either order.
    const ids = plan.compared.map((one) => one.configVersionId);
    const { baselineId, configVersionId } = pair;
    if (
      baselineId === configVersionId ||
      !ids.includes(baselineId) ||
      !ids.includes(configVersionId)
    ) {
      throw new BadRequestException(
        'Choose two different configs compared with the baseline in this experiment.',
      );
    }
    const versions = await readConfigVersions(this.database, {
      id: { in: [baselineId, configVersionId] },
    });
    const baseline = versions.find((one) => one.versionId === baselineId);
    const version = versions.find((one) => one.versionId === configVersionId);
    if (!baseline || !version) throw noSuchExperiment();
    const request = await readComparisonRequest(this.database, id, pair);
    try {
      const results = await workOutResults(this.settings.gradingUrl, request);
      return {
        exploratory: true,
        baselineId,
        comparison: describeComparison(baseline, version),
        ...results,
      };
    } catch {
      throw new ServiceUnavailableException(
        'The grading service could not compare this pair. Try again later.',
      );
    }
  }

  /** How far the statistical calibration of an experiment's design is, and what it says once it is there. */
  async readStatisticalCalibration(
    projectId: string,
    id: string,
  ): Promise<StatisticalCalibrationAnswer> {
    const experiment = isId(id)
      ? await this.database.experiment.findUnique({
          where: { id, projectId },
          select: { statisticalCalibration: true },
        })
      : null;
    if (!experiment) throw noSuchExperiment();
    if (!experiment.statisticalCalibration) {
      throw new ConflictException('The plan is not locked, so its design can still change.');
    }
    return readStoredCalibration(experiment.statisticalCalibration);
  }

  private async review(database: Prisma.TransactionClient, plan: Plan): Promise<PlanReview> {
    return reviewPlan(plan, await this.readParts(database, plan));
  }

  private async readParts(
    database: Prisma.TransactionClient,
    { baselineId, compared, agentIds, tasks }: Plan,
  ): Promise<PlanParts> {
    const configVersionIds = [baselineId ?? [], compared.map((one) => one.configVersionId)].flat(2);
    const [configVersions, agents, storedTasks] = await Promise.all([
      readConfigVersions(database, { id: { in: configVersionIds } }),
      database.agent.findMany({
        where: { id: { in: agentIds } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      database.task.findMany({
        where: { agentId: { in: agentIds } },
        select: {
          agentId: true,
          versions: { select: { id: true }, orderBy: { number: 'desc' } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const planned = new Set(tasks.map(({ taskVersionId }) => taskVersionId));
    return {
      configVersions,
      agents,
      tasks: storedTasks.flatMap(({ agentId, versions }) => {
        const version = versions.find(({ id }) => planned.has(id)) ?? versions[0];
        return version ? [{ versionId: version.id, agent: { id: agentId } }] : [];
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
        data: { name, plan: toJson(withVersions(plan, madeFrom)) },
      });
      if (count === 0) throw await this.reasonNotDraft(transaction, projectId, id);
    });
    return this.read(projectId, id);
  }

  private async reasonNotDraft(
    database: Prisma.TransactionClient,
    projectId: string,
    id: string,
  ): Promise<NotFoundException | ConflictException> {
    const experiment = await database.experiment.findUnique({ where: { id, projectId } });
    if (!experiment?.lockedAt) return noSuchExperiment();
    const at = experiment.lockedAt.toISOString();
    return new ConflictException(`The plan was locked at ${at}, when the run started.`);
  }

  /**
   * Locks the plan of a draft and starts its run. Throws the reason when it cannot, and then nothing
   * has changed. Nothing is queued here: the orchestrator looks for experiments that are running.
   */
  async start(
    projectId: string,
    id: string,
    { seed = randomInt(LARGEST_SEED + 1) }: Start,
    startedById: string,
  ): Promise<ExperimentAnswer> {
    if (!isId(id)) throw noSuchExperiment();
    await this.database.$transaction(
      async (transaction) => {
        // The plan that is checked is the one that is locked, and only one start gets to it.
        await transaction.$executeRaw`
          SELECT 1 FROM "Experiment" WHERE "id" = ${id}::uuid FOR UPDATE`;
        const experiment = await transaction.experiment.findUnique({ where: { id, projectId } });
        if (!experiment) throw noSuchExperiment();
        if (experiment.state !== 'draft') {
          throw new ConflictException('The run has already started.');
        }
        const plan = planSchema.parse(experiment.plan);
        await this.checkReady(transaction, plan);
        await lockPlan(transaction, {
          projectId,
          experimentId: id,
          plan,
          seed,
          terms: this.settings.defaultTrialTerms,
          startedById,
        });
      },
      { timeout: START_LIMIT_MS },
    );
    return this.read(projectId, id);
  }

  private async checkReady(database: Prisma.TransactionClient, plan: Plan): Promise<void> {
    const { ready, readiness, trialCount } = await this.review(database, plan);
    const missing = readiness.filter(({ state }) => state === 'missing').map(({ text }) => text);
    const taskVersions = await database.taskVersion.findMany({
      where: { id: { in: plan.tasks.map(({ taskVersionId }) => taskVersionId) } },
      include: { task: true },
    });
    const tooWide = taskVersions.flatMap(({ task, networkPolicy }) => {
      const reason = reasonTooWide(networkPolicy, this.settings.widestNetworkPolicy);
      return reason === undefined ? [] : [`${task.name} ${reason}`];
    });
    if (ready && tooWide.length === 0 && trialCount <= MOST_TRIALS) return;
    const reasons = [
      ...missing.map((text) => `${text}.`),
      ...tooWide,
      ...(trialCount > MOST_TRIALS
        ? [
            `It has ${trialCount.toLocaleString('en')} trials, and at most ${MOST_TRIALS.toLocaleString('en')} can start at once.`,
          ]
        : []),
    ];
    throw new ConflictException({
      statusCode: HttpStatus.CONFLICT,
      message: `The plan is not ready. ${reasons.join(' ')}`,
      readiness,
    });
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
