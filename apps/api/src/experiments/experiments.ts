import { randomInt } from 'node:crypto';
import {
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { readConfigVersions } from '../configs/config-versions.js';
import { saveConfigChanges } from '../configs/save-config-changes.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import type { Experiment, Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { SETTINGS, type Settings } from '../settings.js';
import { readTaskVersions } from '../tasks/task-versions.js';
import { reasonTooWide } from '../tasks/widest-policy.js';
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
import { previewCopy } from './preview-copy.js';
import { reviewPlan, type PlanReview } from './review-plan.js';
import { tasksToPlan } from './settings.js';
import { takeNewerTasks } from './take-newer-tasks.js';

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

  /** Says what a copy would hold and what has changed since, and makes nothing. */
  async previewCopy(projectId: string, id: string): Promise<CopyPreview> {
    const { name, plan: stored } = await this.findExperiment(projectId, id);
    const plan = planSchema.parse(stored);
    const [parts, limits] = await Promise.all([readParts(this.database, plan), this.limits.read()]);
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
    const plan = await takeNewerTasks(
      this.database,
      { ...planSchema.parse(source.plan), hypothesis: '' },
      newerTaskVersionIds,
    );
    return this.database.experiment.create({
      data: {
        projectId,
        name: nameOfCopy(source.name),
        ownerId,
        plan: toJson(plan),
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
                trials: await countTrials(transaction, id),
              };
        const review = await this.review(transaction, plan, { isLocked: lock !== null });
        return { ...rest, plan, review, lock };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async readTrials(projectId: string, id: string): Promise<ExperimentTrial[]> {
    await this.findExperiment(projectId, id);
    return readRunOrder(this.database, id);
  }

  private async review(
    database: Prisma.TransactionClient,
    plan: Plan,
    { isLocked }: { isLocked: boolean },
  ): Promise<PlanReview> {
    const [{ taskVersions, ...parts }, limits] = await Promise.all([
      readParts(database, plan),
      isLocked ? null : this.limits.read(database),
    ]);
    return reviewPlan(plan, { ...parts, tasks: tasksToPlan(plan, taskVersions), limits });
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
    const { ready, readiness, trialCount } = await this.review(database, plan, {
      isLocked: false,
    });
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

/** What the ids of a plan stand for, with every version of every task it could use. */
async function readParts(
  database: Prisma.TransactionClient,
  { baselineId, compared, agentIds }: Plan,
) {
  const configVersionIds = [baselineId ?? [], compared.map((one) => one.configVersionId)].flat(2);
  const [configVersions, agents, taskVersions] = await Promise.all([
    readConfigVersions(database, { id: { in: configVersionIds } }),
    database.agent.findMany({
      where: { id: { in: agentIds } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    readTaskVersions(database, { task: { agentId: { in: agentIds } } }),
  ]);
  return { configVersions, agents, taskVersions };
}

function noSuchExperiment(): NotFoundException {
  return new NotFoundException('This project has no such experiment.');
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
