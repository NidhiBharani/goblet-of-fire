import { randomInt } from 'node:crypto';
import {
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  type NotFoundException,
} from '@nestjs/common';
import { readConfigVersions } from '../configs/config-versions.js';
import { saveConfigChanges } from '../configs/save-config-changes.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { ExperimentLimitsStore, reasonOverLimit } from '../experiment-limits/experiment-limits.js';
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
import { readTrialAverages } from './trial-averages.js';
import { estimatePlan, estimateSchema } from './estimate.js';
import { readSpend } from './spend.js';
import { countTrials, readRunOrder } from './experiment-trials.js';
import { lockPlan } from './lock-plan.js';
import { noSuchExperiment } from './no-such-experiment.js';
import { emptyPlan, planSchema, spendingCapSchema, type Plan } from './plan.js';
import type { RunEvent } from './run-event.schema.js';
import { pauseReasons, readRunEvents } from './run-events.js';
import { reviewPlan, type PlanParts } from './review-plan.js';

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
            concurrentTrials: true,
            pauseReason: true,
            spendingCap: true,
            estimate: true,
            runs: {
              select: { number: true, configVersionId: true },
              orderBy: { number: 'asc' },
            },
            runEvents: {
              where: { type: 'paused' },
              select: { at: true, by: { select: { name: true } } },
              orderBy: [{ at: 'desc' }, { id: 'desc' }],
              take: 1,
            },
          },
        });
        if (!experiment) throw noSuchExperiment();
        const {
          lockedAt,
          plannedComparisons,
          seed,
          runs,
          runEvents,
          pauseReason,
          spendingCap,
          estimate: original,
          ...rest
        } = experiment;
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
        const [lastPause] = runEvents;
        const pause =
          lastPause && pauseReason
            ? {
                at: lastPause.at.toISOString(),
                by: lastPause.by?.name ?? null,
                reason: pauseReasons[pauseReason],
              }
            : null;
        const cap = spendingCapSchema.nullable().parse(spendingCap);
        const budget = lock ? (await readSpend(transaction, id)).budget(cap) : null;
        const parts = await this.readParts(transaction, plan);
        const trialAverages = lock ? null : await readTrialAverages(transaction, projectId);
        const estimate = trialAverages
          ? estimatePlan(plan, parts.configVersions, trialAverages)
          : estimateSchema.nullable().parse(original);
        return {
          ...rest,
          plan,
          review: reviewPlan(plan, parts),
          estimate,
          trialAverages,
          budget,
          lock,
          pause,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async readTrials(projectId: string, id: string): Promise<ExperimentTrial[]> {
    await this.checkExists(projectId, id);
    return readRunOrder(this.database, id);
  }

  async readRunEvents(projectId: string, id: string): Promise<RunEvent[]> {
    await this.checkExists(projectId, id);
    return readRunEvents(this.database, id);
  }

  private async checkExists(projectId: string, id: string): Promise<void> {
    const experiment = isId(id)
      ? await this.database.experiment.findUnique({
          where: { id, projectId },
          select: { id: true },
        })
      : null;
    if (!experiment) throw noSuchExperiment();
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
        const parts = await this.readParts(transaction, plan);
        await this.checkReady(transaction, plan, parts);
        const averages = await readTrialAverages(transaction, projectId);
        await lockPlan(transaction, {
          projectId,
          experimentId: id,
          plan,
          seed,
          estimate: estimatePlan(plan, parts.configVersions, averages),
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
    plan: Plan,
    parts: PlanParts,
  ): Promise<void> {
    const { ready, readiness, trialCount } = reviewPlan(plan, parts);
    const missing = readiness.filter(({ state }) => state === 'missing').map(({ text }) => text);
    const taskVersions = await database.taskVersion.findMany({
      where: { id: { in: plan.tasks.map(({ taskVersionId }) => taskVersionId) } },
      include: { task: true },
    });
    const tooWide = taskVersions.flatMap(({ task, networkPolicy }) => {
      const reason = reasonTooWide(networkPolicy, this.settings.widestNetworkPolicy);
      return reason === undefined ? [] : [`${task.name} ${reason}`];
    });
    const limits = await this.limits.read(database);
    const over = reasonOverLimit(limits, 'concurrentTrials', plan.execution.concurrentTrials);
    if (ready && !over && tooWide.length === 0 && trialCount <= MOST_TRIALS) return;
    const reasons = [
      ...missing.map((text) => `${text}.`),
      ...tooWide,
      ...(over ? [over] : []),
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
