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
import { readHarnessBuilds, readModelEntries } from '../configs/config-parts.js';
import { readConfigVersions } from '../configs/config-versions.js';
import { saveConfigChanges } from '../configs/save-config-changes.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import type { Experiment, Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { SETTINGS, type Settings } from '../settings.js';
import { readTaskVersions } from '../tasks/task-versions.js';
import {
  LARGEST_SEED,
  LONGEST_NAME,
  type Copy,
  type CopyPreview,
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
import { variableOf } from './presets.js';
import { previewCopy } from './preview-copy.js';
import { describeComparison, reviewPlan, type PlanReview } from './review-plan.js';
import { tasksToPlan } from './settings.js';
import { takeNewerTasks } from './take-newer-tasks.js';

/** Writing more at once would keep the person who starts it waiting for too long. */
const MOST_TRIALS = 20_000;
const START_LIMIT_MS = 60_000;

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
      data: {
        projectId,
        name,
        ownerId,
        plan: toJson({ ...emptyPlan, taskSetVersionId: await this.latestSet(projectId) }),
      },
      select: { id: true },
    });
  }

  private async latestSet(projectId: string) {
    return (
      (
        await this.database.taskSetVersion.findFirst({
          where: { set: { projectId } },
          orderBy: [{ createdAt: 'desc' }, { number: 'desc' }],
        })
      )?.id ?? null
    );
  }
  /** Says what a copy would hold and what has changed since, and makes nothing. */
  async previewCopy(projectId: string, id: string): Promise<CopyPreview> {
    const { name, plan: stored } = await this.findExperiment(projectId, id);
    const plan = planOfCopy(stored);
    const [parts, limits] = await Promise.all([
      readParts(this.database, projectId),
      this.limits.read(),
    ]);
    return { name, ...previewCopy(plan, { ...parts, limits }) };
  }

  /**
   * Makes a draft with the whole plan of an experiment, so that every part a plan gains is copied
   * too. Only the hypothesis stays behind: a new experiment asks its own question.
   */
  async copy(
    projectId: string,
    id: string,
    { newerTaskVersionIds }: Copy,
    ownerId: string,
  ): Promise<{ id: string }> {
    const source = await this.findExperiment(projectId, id);
    const plan = await takeNewerTasks(this.database, planOfCopy(source.plan), newerTaskVersionIds);
    if (newerTaskVersionIds.length) {
      const published = await this.database.taskSetVersion.findFirst({
        where: {
          set: { projectId },
          taskVersionIds: { hasEvery: plan.tasks.map((t) => t.taskVersionId) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (!published) throw new ConflictException('Choose task versions published together.');
      plan.taskSetVersionId = published.id;
    }
    return this.database.experiment.create({
      data: {
        projectId,
        name: nameOfCopy(source.name),
        ownerId,
        plan: toJson(plan),
        variable: variableOf(plan.presets),
        copiedFromId: source.id,
      },
      select: { id: true },
    });
  }

  private async findExperiment(projectId: string, id: string): Promise<Experiment> {
    const experiment = isId(id)
      ? await this.database.experiment.findUnique({ where: { id, projectId } })
      : null;
    if (!experiment) throw noSuchExperiment();
    return experiment;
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
            copiedFrom: { select: { id: true, name: true } },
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
        const published = plan.taskSetVersionId
          ? await transaction.taskSetVersion.findUnique({
              where: { id: plan.taskSetVersionId },
              include: { set: true },
            })
          : null;
        const taskSetVersion = published
          ? {
              id: published.id,
              name: published.set.name,
              number: published.number,
              incompleteReviewIds: published.incompleteReviewIds,
            }
          : null;
        return {
          ...rest,
          plan,
          taskSetVersion,
          review: await this.review(transaction, projectId, plan, { isLocked: lock !== null }),
          lock,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async readTrials(projectId: string, id: string): Promise<ExperimentTrial[]> {
    await this.findExperiment(projectId, id);
    return readRunOrder(this.database, id);
  }

  /** The stored results of an experiment. The orchestrator has them worked out once it is completed. */
  async readResults(projectId: string, id: string): Promise<Results> {
    const experiment = isId(id)
      ? await this.database.experiment.findUnique({
          where: { id, projectId },
          select: { state: true, plan: true, results: { omit: { experimentId: true } } },
        })
      : null;
    if (!experiment) throw noSuchExperiment();
    const { state, results } = experiment;
    if (!endedStates.includes(state)) return { state: 'trials not ended' };
    if (!results) return { state: 'being worked out' };
    const { taskSetVersionId } = planSchema.parse(experiment.plan);
    const published = taskSetVersionId
      ? await this.database.taskSetVersion.findUnique({
          where: { id: taskSetVersionId },
          include: { set: true },
        })
      : null;
    return {
      state: 'worked out',
      taskSetVersionId,
      taskSetName: published?.set.name ?? null,
      taskSetNumber: published?.number ?? null,
      incompleteReviewIds: published?.incompleteReviewIds ?? [],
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

  private async review(
    database: Prisma.TransactionClient,
    projectId: string,
    plan: Plan,
    { isLocked }: { isLocked: boolean },
  ): Promise<PlanReview> {
    const [{ taskVersions, ...parts }, limits] = await Promise.all([
      readParts(database, projectId),
      isLocked ? null : this.limits.read(database),
    ]);
    const set = plan.taskSetVersionId
      ? await database.taskSetVersion.findUnique({ where: { id: plan.taskSetVersionId } })
      : null;
    return reviewPlan(plan, {
      ...parts,
      tasks: tasksToPlan(
        plan,
        taskVersions.filter((v) => set?.taskVersionIds.includes(v.versionId)),
      ),
      limits,
    });
  }

  /**
   * Puts a new name and plan in place of a draft's own. A changed config gets its next version,
   * which the plan then names. When anything is refused, nothing is saved.
   */
  async save(
    projectId: string,
    id: string,
    { name, plan, configChanges }: Draft,
    savedById: string,
  ): Promise<ExperimentAnswer> {
    if (!isId(id)) throw noSuchExperiment();
    plan.taskSetVersionId ??= await this.latestSet(projectId);
    await checkPlan(this.database, projectId, plan);
    await checkConfigChanges(this.database, plan, configChanges, await this.limits.read());
    await this.database.$transaction(async (transaction) => {
      const madeFrom = await saveConfigChanges(transaction, configChanges, savedById);
      const { count } = await transaction.experiment.updateMany({
        where: { id, projectId, state: 'draft' },
        data: {
          name,
          plan: toJson(withVersions(plan, madeFrom)),
          variable: variableOf(plan.presets),
        },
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
        await this.checkReady(transaction, projectId, plan);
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

  private async checkReady(
    database: Prisma.TransactionClient,
    projectId: string,
    plan: Plan,
  ): Promise<void> {
    const { ready, readiness, trialCount } = await this.review(database, projectId, plan, {
      isLocked: false,
    });
    const missing = readiness.filter(({ state }) => state === 'missing').map(({ text }) => text);
    const set = plan.taskSetVersionId
      ? await database.taskSetVersion.findFirst({
          where: { id: plan.taskSetVersionId, set: { projectId } },
        })
      : null;
    if (plan.tasks.some((t) => !set?.taskVersionIds.includes(t.taskVersionId)))
      throw new ConflictException('Choose tasks from one published version.');
    const versions = await database.taskVersion.findMany({
      where: { id: { in: plan.tasks.map((t) => t.taskVersionId) } },
      select: { sessions: true },
    });
    if (versions.some((v) => Array.isArray(v.sessions) && v.sessions.length > 1))
      throw new ConflictException('Running several sessions needs TSK-03.');
    if (ready && trialCount <= MOST_TRIALS) return;
    const reasons = [
      ...missing.map((text) => `${text}.`),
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

/** All that a plan of a project can name, with every version of every task. */
async function readParts(database: Prisma.TransactionClient, projectId: string) {
  const [configVersions, harnessBuilds, modelEntries, agents, taskVersions] = await Promise.all([
    readConfigVersions(database, { config: { projectId } }),
    readHarnessBuilds(database),
    readModelEntries(database),
    database.agent.findMany({
      where: { projectId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    readTaskVersions(database, { task: { projectId } }),
  ]);
  return { configVersions, harnessBuilds, modelEntries, agents, taskVersions };
}

function noSuchExperiment(): NotFoundException {
  return new NotFoundException('This project has no such experiment.');
}

/** The preview and the copy carry the same setup, without the source's hypothesis. */
function planOfCopy(stored: Experiment['plan']): Plan {
  return { ...planSchema.parse(stored), hypothesis: '' };
}

/** The end of a name that would be too long is left out, whole characters at a time. */
function nameOfCopy(name: string): string {
  const characters = Array.from(`Copy of ${name}`);
  while (characters.join('').length > LONGEST_NAME) characters.pop();
  return characters.join('').trim();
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
