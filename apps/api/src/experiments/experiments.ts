import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { readConfigVersions } from '../configs/config-versions.js';
import { saveConfigChanges } from '../configs/save-config-changes.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
import { reasonOverLimit } from '../experiment-limits/over-limit.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { SETTINGS, type Settings } from '../settings.js';
import {
  LARGEST_SEED,
  type ConcurrentTrials,
  type Draft,
  type ExperimentAnswer,
  type ExperimentList,
  type ExperimentTrial,
  type NewExperiment,
  type Start,
} from './experiment.schema.js';
import { checkConfigChanges } from './check-config-changes.js';
import { checkPlan } from './check-plan.js';
import { countTrials, readRunOrder } from './experiment-trials.js';
import { lockPlan } from './lock-plan.js';
import { findOverLimits } from './over-limits.js';
import { emptyPlan, planSchema, type Execution, type Plan } from './plan.js';
import { isObstacle, reviewPlan, type PlanParts, type PlanReview } from './review-plan.js';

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

  /** The terms every trial of the platform has by default, and the Settings sheet for the rest. */
  private get executionDefaults(): Execution {
    return { ...emptyPlan.execution, ...this.settings.defaultTrialTerms };
  }

  /** A plan as it is stored. One from before the execution settings ran under the defaults. */
  private readPlan(stored: Prisma.JsonValue): Plan {
    const execution = this.executionDefaults;
    return planSchema.parse({ execution, ...z.record(z.string(), z.unknown()).parse(stored) });
  }

  async list(projectId: string): Promise<ExperimentList> {
    const experiments = await this.database.experiment.findMany({
      where: { projectId },
      select: { ...summary, plan: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const listed = experiments.map(({ plan, ...experiment }) => ({
      experiment,
      draft: experiment.state === 'draft' ? this.readPlan(plan) : null,
    }));
    const drafts = listed.flatMap(({ draft }) => draft ?? []);
    const [limits, configs] = await Promise.all([
      this.limits.read(),
      readPlannedConfigs(this.database, ...drafts),
    ]);
    return listed.map(({ experiment, draft }) => {
      const overLimits = draft ? findOverLimits(draft, configs, limits) : [];
      return { ...experiment, overLimits: overLimits.map(({ text }) => text) };
    });
  }

  /** Makes a draft, which costs nothing. */
  async create(
    projectId: string,
    { name }: NewExperiment,
    ownerId: string,
  ): Promise<{ id: string }> {
    const plan: Plan = { ...emptyPlan, execution: this.executionDefaults };
    return this.database.experiment.create({
      data: { projectId, name, ownerId, plan: toJson(plan) },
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
        const plan = this.readPlan(experiment.plan);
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
        return {
          ...rest,
          plan,
          review: await this.review(transaction, plan, { isDraft: lock === null }),
          executionDefaults: this.executionDefaults,
          lock,
        };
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

  private async review(
    database: Prisma.TransactionClient,
    plan: Plan,
    { isDraft }: { isDraft: boolean },
  ): Promise<PlanReview> {
    const limits = isDraft ? await this.limits.read(database) : null;
    return reviewPlan(plan, { ...(await this.readParts(database, plan)), limits });
  }

  private async readParts(
    database: Prisma.TransactionClient,
    plan: Plan,
  ): Promise<Omit<PlanParts, 'limits'>> {
    const { agentIds, tasks } = plan;
    const [configVersions, agents, storedTasks] = await Promise.all([
      readPlannedConfigs(database, plan),
      database.agent.findMany({
        where: { id: { in: agentIds } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      database.task.findMany({
        where: { agentId: { in: agentIds } },
        select: {
          agentId: true,
          name: true,
          versions: {
            select: { id: true, networkPolicy: true, allowedDomains: true },
            orderBy: { number: 'desc' },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const planned = new Set(tasks.map(({ taskVersionId }) => taskVersionId));
    return {
      configVersions,
      agents,
      executionDefaults: this.executionDefaults,
      tasks: storedTasks.flatMap(({ agentId, name, versions }) => {
        const version = versions.find(({ id }) => planned.has(id)) ?? versions[0];
        if (!version) return [];
        const { id: versionId, networkPolicy, allowedDomains } = version;
        return [{ versionId, name, agent: { id: agentId }, networkPolicy, allowedDomains }];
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
    const stored = isId(id)
      ? await this.database.experiment.findUnique({ where: { id, projectId } })
      : null;
    if (!stored) throw noSuchExperiment();
    if (stored.state !== 'draft') throw await this.reasonNotDraft(this.database, projectId, id);
    await checkPlan(this.database, projectId, plan);
    const limits = await this.limits.read();
    await checkConfigChanges(this.database, plan, configChanges, limits);
    await this.checkLimits(this.readPlan(stored.plan), { name, plan, configChanges }, limits);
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

  /**
   * Throws the limits that a new plan goes over. A value that was in the draft already is only marked:
   * a limit that was lowered since must not keep a person from saving the rest.
   */
  private async checkLimits(
    before: Plan,
    { plan, configChanges }: Draft,
    limits: LimitsInForce,
  ): Promise<void> {
    const overLimits = async (one: Plan) =>
      findOverLimits(one, await readPlannedConfigs(this.database, one), limits);
    const known = new Set((await overLimits(before)).map(({ text }) => text));
    // What a change puts in place of a version is checked with the change.
    const changed = new Set(configChanges.map((one) => one.configVersionId));
    const unchanged: Plan = {
      ...plan,
      baselineId: changed.has(plan.baselineId ?? '') ? null : plan.baselineId,
      compared: plan.compared.filter(({ configVersionId }) => !changed.has(configVersionId)),
    };
    const added = (await overLimits(unchanged)).filter(({ text }) => !known.has(text));
    if (added.length > 0) {
      throw new BadRequestException(added.map(({ text }) => `${text}.`).join(' '));
    }
  }

  private async reasonNotDraft(
    database: Prisma.TransactionClient,
    projectId: string,
    id: string,
  ): Promise<NotFoundException | ConflictException> {
    const experiment = await database.experiment.findUnique({ where: { id, projectId } });
    if (!experiment?.lockedAt) return noSuchExperiment();
    const at = experiment.lockedAt.toISOString();
    return new ConflictException(
      `The plan was locked at ${at}, when the run started. Only the concurrent trials can still change. Copy the experiment to change anything else.`,
    );
  }

  /** The one setting that a running experiment takes. It holds from the next trial that starts. */
  async changeConcurrentTrials(
    projectId: string,
    id: string,
    { concurrentTrials }: ConcurrentTrials,
  ): Promise<ExperimentAnswer> {
    if (!isId(id)) throw noSuchExperiment();
    const limits = await this.limits.read();
    await this.database.$transaction(async (transaction) => {
      const { state, plan } = await this.lockRow(transaction, projectId, id);
      if (state === 'draft') {
        throw new ConflictException('The run has not started. Change the draft instead.');
      }
      if (state !== 'running') throw new ConflictException('The run is over.');
      const over = reasonOverLimit(limits, 'concurrentTrials', concurrentTrials);
      if (over !== undefined) throw new BadRequestException(`${over}.`);
      const stored = this.readPlan(plan);
      const changed: Plan = { ...stored, execution: { ...stored.execution, concurrentTrials } };
      await transaction.experiment.update({ where: { id }, data: { plan: toJson(changed) } });
    });
    return this.read(projectId, id);
  }

  /** Reads an experiment and keeps every other change to it waiting until the transaction ends. */
  private async lockRow(transaction: Prisma.TransactionClient, projectId: string, id: string) {
    await transaction.$executeRaw`
      SELECT 1 FROM "Experiment" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const experiment = await transaction.experiment.findUnique({ where: { id, projectId } });
    if (!experiment) throw noSuchExperiment();
    return experiment;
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
        const experiment = await this.lockRow(transaction, projectId, id);
        if (experiment.state !== 'draft') {
          throw new ConflictException('The run has already started.');
        }
        const plan = this.readPlan(experiment.plan);
        await this.checkReady(transaction, plan);
        await lockPlan(transaction, {
          projectId,
          experimentId: id,
          plan,
          seed,
          startedById,
        });
      },
      { timeout: START_LIMIT_MS },
    );
    return this.read(projectId, id);
  }

  private async checkReady(database: Prisma.TransactionClient, plan: Plan): Promise<void> {
    const { ready, readiness, trialCount } = await this.review(database, plan, {
      isDraft: true,
    });
    if (ready && trialCount <= MOST_TRIALS) return;
    const reasons = [
      ...readiness.filter(isObstacle).map(({ text }) => `${text}.`),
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

/** The config versions that any of the plans name. */
async function readPlannedConfigs(database: Prisma.TransactionClient, ...plans: Plan[]) {
  const ids = plans.flatMap(({ baselineId, compared }) => [
    ...(baselineId === null ? [] : [baselineId]),
    ...compared.map(({ configVersionId }) => configVersionId),
  ]);
  return readConfigVersions(database, { id: { in: ids } });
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
