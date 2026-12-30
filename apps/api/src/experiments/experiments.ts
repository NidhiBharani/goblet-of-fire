import { traceEstimates } from './trace-estimates.js';
import { availableTask } from '../tasks/versions.js';
import { checkTarget } from '../access/access.guard.js';
import type { Caller } from '../access/caller.js';
import { copyMatrix, requireDraftOwner, retainMatrix, selectMatrix } from './matrix.js';
import { configPartNames, differencesBetween } from '../configs/config-difference.js';
import { currentJudge } from '../judge/judge-choice.js';
import { registryPrices } from './registry-prices.js';
import { startingPlan, storedDefaults } from './defaults.js';
import { setupProblems } from './setup-problems.js';
import { storedSetupSchema } from './options.schema.js';
import { NotFoundException as MissingSetup } from '@nestjs/common';
import type { MadeExperiment } from './experiment.schema.js';
import { earlierExperiments } from './follow-up.js';
import { checkCap } from './project-budget.js';
import type { TrialFilters } from '../trials/failures.schema.js';
import {
  scoringTasks,
  officialFigures,
  officialScore,
  storedResults,
} from '../judge/score-versions.js';
import { excludedSchema, changesSchema } from '../judge/judge.schema.js';
import { planJudge } from '../judge/plan-judge.js';
import { checkConfig, explainRefusal, refuseInvalid } from '../capabilities/check-config.js';
import { draftProfile, reusedPlan } from './draft-profile.js';
import type { ConfigVersionAnswer } from '../configs/config.schema.js';
import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  HttpStatus,
  Inject,
  Injectable,
  type NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { parseComparisonResult } from '@goblet/contracts';
import { readHarnessBuilds, readModelEntries } from '../configs/config-parts.js';
import { readConfigVersions } from '../configs/config-versions.js';
import { saveConfigChanges } from '../configs/save-config-changes.js';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { ExperimentLimitsStore } from '../experiment-limits/experiment-limits.js';
import type { LimitsInForce } from '../experiment-limits/experiment-limits.schema.js';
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
  type ExperimentList,
  type ExperimentFilters,
  type ExperimentTrial,
  type NewExperiment,
  type Repeat,
  type Start,
} from './experiment.schema.js';
import { checkConfigChanges } from './check-config-changes.js';
import { checkPlan } from './check-plan.js';
import { readTrialAverages } from './trial-averages.js';
import { draftEstimate, estimatePlan, estimateSchema } from './estimate.js';
import { experimentCosts, readSpend, spendReport } from './spend.js';
import { countTrials, readRunOrder } from './experiment-trials.js';
import { lockPlan } from './lock-plan.js';
import { findOverLimits } from './over-limits.js';
import { noSuchExperiment } from './no-such-experiment.js';
import {
  comparisonLabel,
  editablePlan,
  effectivePlan,
  emptyPlan,
  nowComparing,
  plannedPairs,
  uniqueComparisons,
  planSchema,
  spendingCapSchema,
  type Execution,
  type Plan,
} from './plan.js';
import {
  readStoredCalibration,
  type StatisticalCalibrationAnswer,
} from './statistical-calibration.schema.js';
import { endedStates, readComparisonRequest } from './comparison-request.js';
import { workOutResults } from './work-out-results.js';
import { taskGroups } from './task-groups.js';
import { readTaskResults, saveEvaluatedConfigs } from './task-results.js';
import type {
  ExploratoryPair,
  ExploratoryResults,
  Results,
  SaveEvaluated,
  TaskResults,
} from './results.schema.js';
import { readValidity } from './validity.js';
import type { Validity } from './validity.schema.js';
import { variableOf } from './presets.js';
import type { ReviewLabel } from '../reviews/label.schema.js';
import { labels, planReviews, reviewed, unfinished } from '../reviews/labels.js';
import { previewRepeat } from './preview-repeat.js';
import { previewCopy } from './preview-copy.js';
import {
  describeComparison,
  isObstacle,
  reviewPlan,
  type PlanParts,
  type ReadinessItem,
} from './review-plan.js';
import { takeNewerTasks } from './take-newer-tasks.js';
import type { RunEvent } from './run-event.schema.js';
import { pauseReasons, readRunEvents } from './run-events.js';

/** Writing more at once would keep the person who starts it waiting for too long. */
const MOST_TRIALS = 20_000;
const START_LIMIT_MS = 60_000;

const summary = {
  id: true,
  name: true,
  state: true,
  variable: true,
  owner: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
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

  async list(projectId: string, filters: ExperimentFilters): Promise<ExperimentList> {
    // Keep large result documents and the sets of IDs passed to spend and scoring bounded.
    const size = 50;
    const limits = await this.limits.read();
    const search = filters.search?.toLowerCase();
    const matches: ExperimentList = [];
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.listBatch(projectId, filters, limits, size, cursor);
      for (const row of rows) {
        if (!search || [row.name, row.variable].some((s) => s?.toLowerCase().includes(search)))
          matches.push(row);
      }
      if (rows.length < size) return matches;
      cursor = rows.at(-1)?.id;
    }
  }

  private async listBatch(
    projectId: string,
    filters: ExperimentFilters,
    limits: LimitsInForce,
    take: number,
    cursor?: string,
  ): Promise<ExperimentList> {
    const {
      status,
      ownerId,
      awaitingDiagnosis = filters['awaiting-diagnosis'] === 'left-out'
        ? 'leftOut'
        : 'countedAsFailures',
    } = filters;
    const experiments = await this.database.experiment.findMany({
      take,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      where: {
        projectId,
        archivedAt: null,
        ...(status && { state: status }),
        ...(ownerId && { ownerId }),
      },
      select: {
        ...summary,
        plan: true,
        runEvents: {
          where: { type: { in: ['cancelled', 'completed'] } },
          orderBy: { at: 'desc' },
          take: 1,
          select: { at: true },
        },
        results: {
          select: {
            awaitingDiagnosis: true,
            countedAsFailures: awaitingDiagnosis === 'countedAsFailures',
            leftOut: awaitingDiagnosis === 'leftOut',
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    if (!experiments.length) return [];
    const listed = experiments.map(({ plan, ...experiment }) => ({
      experiment,
      plan: this.readPlan(plan),
    }));
    const [configs, costs] = await Promise.all([
      readPlannedConfigs(this.database, ...listed.map((r) => r.plan)),
      experimentCosts(
        this.database,
        experiments.map(({ id }) => id),
      ),
    ]);
    const figures = await officialFigures(
      this.database,
      experiments.map((e) => e.id),
    );
    const byId = new Map(configs.map((c) => [c.versionId, c]));
    function axis(plan: Plan) {
      const base = plan.baselineId && byId.get(plan.baselineId);
      if (!base) return null;
      const changed = new Set(
        plan.compared.flatMap((c) => {
          const other = byId.get(c.configVersionId);
          return other ? differencesBetween(base, other) : [];
        }),
      );
      const [part] = changed;
      return changed.size > 1 ? 'Several' : part ? configPartNames[part] : null;
    }
    return listed.map(({ experiment: { results: original, runEvents, ...experiment }, plan }) => {
      const scoring = figures.get(experiment.id);
      const results = scoring?.results ?? original;
      const overLimits = experiment.state === 'draft' ? findOverLimits(plan, configs, limits) : [];
      const comparisons =
        experiment.state === 'completed' && results
          ? parseComparisonResult(results[awaitingDiagnosis]).comparisons
          : [];
      const usd = costs.get(experiment.id);
      return {
        ...experiment,
        variable: experiment.variable ?? axis(plan),
        ...(scoring ? { scoreVersion: scoring.number } : {}),
        overLimits: overLimits.map(({ text }) => text),
        costUsd: usd === undefined ? 0 : usd,
        endedAt: runEvents[0]?.at.toISOString() ?? null,
        mainTasks: plan.tasks.filter(
          ({ main, taskVersionId }) => main && !scoring?.excluded.has(taskVersionId),
        ).length,
        awaitingDiagnosis: results?.awaitingDiagnosis ?? 0,
        leftOut: awaitingDiagnosis === 'leftOut' && results !== null,
        verdicts: comparisons.map(({ reference, config, verdict, stopped_by, main_tasks }) => ({
          referenceId: reference,
          configVersionId: config,
          label: comparisonLabel(plan, reference, config),
          verdict,
          points: main_tasks?.points ?? null,
          mainTasks:
            stopped_by.find((reason) => reason.rule === 'too_few_main_tasks')?.main_tasks ??
            main_tasks?.tasks ??
            null,
        })),
      };
    });
  }

  /** Makes a draft, which costs nothing. */
  async create(
    projectId: string,
    { name, savedSetupId }: NewExperiment,
    ownerId: string,
  ): Promise<MadeExperiment> {
    if (savedSetupId) {
      const setup = await this.database.savedSetup.findUnique({
        where: { projectId, id: savedSetupId, archivedAt: null, disabled: false },
      });
      if (!setup) throw new MissingSetup('No such setup.');
      const { matrixRequest, ...stored } = storedSetupSchema.parse(setup).plan;
      return this.database.$transaction(
        async (tx) => {
          const plan = await reusedPlan(tx, projectId, {
            ...stored,
            hypothesis: '',
          });
          if (matrixRequest) await selectMatrix(tx, projectId, plan, matrixRequest, ownerId);
          const limits = await this.limits.read(tx);
          const parts = {
            ...(await readParts(tx, projectId, false, plan)),
            executionDefaults: this.executionDefaults,
            limits,
          };
          const notMatched = await setupProblems(tx, projectId, plan, parts, limits);
          const draft = await tx.experiment.create({
            data: {
              projectId,
              ownerId,
              createdById: ownerId,
              name,
              plan: toJson(plan),
              variable: variableOf(plan.presets),
            },
            select: { id: true },
          });
          return { ...draft, notMatched };
        },
        { timeout: START_LIMIT_MS },
      );
    }
    const taskSetVersionId = await this.latestSet(projectId);
    return this.database.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Project" WHERE id=${projectId}::uuid FOR NO KEY UPDATE`;
      const plan = await startingPlan(
        tx,
        projectId,
        await this.limits.read(tx),
        this.executionDefaults,
        ownerId,
      );
      return tx.experiment.create({
        data: {
          projectId,
          name,
          ownerId,
          createdById: ownerId,
          plan: toJson({ ...plan, taskSetVersionId }),
        },
        select: { id: true },
      });
    });
  }

  private async latestSet(projectId: string) {
    return (
      (
        await this.database.taskSetVersion.findFirst({
          where: { set: { projectId, archivedAt: null, disabled: false } },
          orderBy: [{ createdAt: 'desc' }, { number: 'desc' }],
        })
      )?.id ?? null
    );
  }
  /** Says what a copy would hold and what has changed since, and makes nothing. */
  async previewCopy(projectId: string, id: string): Promise<CopyPreview> {
    const source = await this.findExperiment(projectId, id);
    const { name } = source;
    const plan = editablePlan({ ...effectivePlan(source, this.executionDefaults), hypothesis: '' });
    const [parts, { defaults }, limits] = await Promise.all([
      readParts(this.database, projectId, false, plan),
      storedDefaults(this.database, projectId),
      this.limits.read(),
    ]);
    return {
      name,
      ...previewCopy(plan, {
        ...parts,
        executionDefaults: defaults?.execution ?? this.executionDefaults,
        projectDefaults: defaults,
        limits,
      }),
    };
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
      await reusedPlan(this.database, projectId, {
        ...effectivePlan(source, this.executionDefaults),
        hypothesis: '',
      }),
      newerTaskVersionIds,
    );
    if (newerTaskVersionIds.length) {
      const published = await this.database.taskSetVersion.findFirst({
        where: {
          set: { projectId, archivedAt: null, disabled: false },
          taskVersionIds: { hasEvery: plan.tasks.map((t) => t.taskVersionId) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (!published) throw new ConflictException('Choose task versions published together.');
      plan.taskSetVersionId = published.id;
    }
    return this.database.$transaction(
      async (tx) => {
        await copyMatrix(tx, projectId, ownerId, plan);
        return tx.experiment.create({
          data: {
            projectId,
            name: derivedName('Copy', source.name),
            ownerId,
            createdById: ownerId,
            plan: toJson(plan),
            variable: variableOf(plan.presets),
            copiedFromId: source.id,
          },
          select: { id: true },
        });
      },
      { timeout: START_LIMIT_MS },
    );
  }

  private async prepareRepeat(database: Prisma.TransactionClient, projectId: string, id: string) {
    const source = isId(id)
      ? await database.experiment.findUnique({ where: { id, projectId } })
      : null;
    if (!source) throw noSuchExperiment();
    if (source.seed === null || !source.lockedAt)
      throw new ConflictException('A draft cannot be repeated.');
    const plan = effectivePlan(source, this.executionDefaults);
    const parts = await this.planParts(database, projectId, plan, { isDraft: true });
    return { originalSeed: source.seed, ...(await previewRepeat(database, source, plan, parts)) };
  }

  async previewRepeat(projectId: string, id: string) {
    return (await this.prepareRepeat(this.database, projectId, id)).preview;
  }

  /** Recheck the proposed changes, create the repeat and lock it in one transaction. */
  async repeat(projectId: string, id: string, { acceptedChanges }: Repeat, ownerId: string) {
    return this.database.$transaction(
      async (transaction) => {
        await transaction.$executeRaw`LOCK TABLE "ExperimentLimitsVersion" IN SHARE MODE`;
        const { originalSeed, preview, adjusted } = await this.prepareRepeat(
          transaction,
          projectId,
          id,
        );
        const { plan, estimate, changes, blockers, tokenLimit } = preview;
        if (blockers.length) throw new ConflictException(blockers.join(' '));
        if (
          changes.length !== acceptedChanges.length ||
          changes.some((change, index) => acceptedChanges[index] !== change)
        ) {
          throw new ConflictException({
            statusCode: 409,
            message: 'Review and accept the current changes before repeating.',
            changes,
          });
        }
        await this.checkReady(transaction, projectId, plan, adjusted);
        const copies = await copyMatrix(transaction, projectId, ownerId, plan);
        for (const config of estimate.configs)
          config.configVersionId = copies.get(config.configVersionId) ?? config.configVersionId;
        const repeat = await transaction.experiment.create({
          data: {
            projectId,
            ownerId,
            createdById: ownerId,
            name: derivedName('Repeat', preview.name),
            variable: variableOf(plan.presets),
            plan: toJson(plan),
            repeatedFromId: id,
            repeatChanges: changes,
            repeatTokenLimit: tokenLimit,
          },
          select: { id: true },
        });
        const draw = randomInt(LARGEST_SEED);
        await lockPlan(transaction, {
          projectId,
          experimentId: repeat.id,
          plan,
          estimate,
          tokenLimit,
          repeatedFromId: id,
          copies,
          seed: draw >= originalSeed ? draw + 1 : draw,
          startedById: ownerId,
        });
        return repeat;
      },
      { timeout: START_LIMIT_MS },
    );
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
            archivedAt: true,
            plan: true,
            lockedAt: true,
            plannedComparisons: true,
            seed: true,
            repeatedFrom: { select: { id: true, name: true } },
            repeatChanges: true,
            repeatTokenLimit: true,
            repeats: {
              where: { projectId },
              select: { id: true, name: true, repeatChanges: true },
              orderBy: { createdAt: 'asc' },
            },
            copiedFrom: { select: { id: true, name: true } },
            followsId: true,
            follows: { select: { id: true, name: true } },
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
              select: { at: true, reason: true, by: { select: { name: true } } },
              orderBy: [{ at: 'desc' }, { id: 'desc' }],
              take: 1,
            },
          },
        });
        if (!experiment) throw noSuchExperiment();
        const {
          archivedAt,
          lockedAt,
          plannedComparisons,
          seed,
          runs,
          runEvents,
          pauseReason,
          spendingCap,
          estimate: original,
          followsId,
          ...rest
        } = experiment;
        const storedPlan = effectivePlan(experiment, this.executionDefaults);
        const plan = lockedAt ? storedPlan : editablePlan(storedPlan);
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
              where: { id: plan.taskSetVersionId, set: { projectId } },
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
        const taskSetChoices = lock
          ? taskSetVersion
            ? [taskSetVersion]
            : []
          : (
              await transaction.taskSetVersion.findMany({
                where: { set: { projectId, archivedAt: null, disabled: false } },
                select: { id: true, number: true, set: { select: { name: true } } },
                orderBy: [{ set: { name: 'asc' } }, { number: 'desc' }],
              })
            ).map(({ id, number, set }) => ({ id, number, name: set.name }));
        const [lastPause] = runEvents;
        const pause =
          lastPause && pauseReason
            ? {
                at: lastPause.at.toISOString(),
                by: lastPause.by?.name ?? null,
                reason: pauseReasons[pauseReason],
                ...(lastPause.reason && { detail: lastPause.reason }),
              }
            : null;
        const cap = spendingCapSchema.nullable().parse(spendingCap);
        const budget = lock ? (await readSpend(transaction, id)).budget(cap) : null;
        const parts = await this.planParts(transaction, projectId, plan, {
          isDraft: lock === null,
          original: storedPlan,
        });
        if (!lock) {
          plan.prices = await registryPrices(transaction, plan.prices, pricePins(plan));
          const ids = new Set([plan.baselineId, ...plan.compared.map((c) => c.configVersionId)]);
          parts.configProblems ??= {};
          for (const version of parts.configVersions) {
            if (
              !ids.has(version.versionId) ||
              !parts.harnessBuilds.some((b) => b.id === version.harnessBuildId)
            )
              continue;
            const reasons = (await checkConfig(transaction, version)).filter(
              (r) => r.setting !== 'modelEntryId',
            );
            if (reasons.length)
              (parts.configProblems[version.versionId] ??= []).push(...reasons.map(explainRefusal));
          }
        }
        const review = reviewPlan(plan, parts);
        const saved = lock ? null : await checkSaved(transaction, projectId, plan);
        if (saved) {
          review.readiness.push(...saved.checks);
          review.ready &&= !saved.checks.some(isObstacle);
          review.limitations.push(...saved.limitations);
        } else {
          const locked = await transaction.scoreVersion.findUnique({
            where: { experimentId_number: { experimentId: id, number: 1 } },
          });
          review.limitations.push(...(locked?.limitations ?? []));
        }
        const trialAverages = lock ? null : await readTrialAverages(transaction, projectId, plan);
        const estimate = trialAverages
          ? draftEstimate(plan, parts.configVersions, trialAverages, parts)
          : estimateSchema.nullable().parse(original);
        return {
          ...rest,
          ...(archivedAt ? { archivedAt: archivedAt.toISOString() } : {}),
          plan,
          taskSetVersion,
          taskSetChoices,
          earlierExperiments: await earlierExperiments(transaction, projectId, followsId),
          executionDefaults: parts.executionDefaults,
          projectDefaults: parts.projectDefaults ?? null,
          review,
          savedChecks: saved?.checks ?? [],
          defaultJudgeId: parts.defaultJudgeId ?? null,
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

  async configVersions(projectId: string, id: string) {
    const { plan } = await this.findExperiment(projectId, id);
    return readPlannedConfigs(this.database, this.readPlan(plan));
  }

  async readTrials(
    projectId: string,
    id: string,
    filters: TrialFilters,
  ): Promise<ExperimentTrial[]> {
    const experiment = await this.findExperiment(projectId, id);
    return readRunOrder(
      this.database,
      id,
      filters,
      ['completed', 'cancelled'].includes(experiment.state)
        ? planSchema.parse(experiment.plan)
        : undefined,
    );
  }

  async readRunEvents(projectId: string, id: string): Promise<RunEvent[]> {
    await this.findExperiment(projectId, id);
    return readRunEvents(this.database, id);
  }

  /** The stored results of an experiment. The orchestrator has them worked out once it is completed. */
  async readResults(projectId: string, id: string): Promise<Results> {
    const experiment = isId(id)
      ? await this.database.experiment.findUnique({
          where: { id, projectId },
          select: {
            state: true,
            plan: true,
            taskReviews: true,
            results: { omit: { experimentId: true } },
          },
        })
      : null;
    if (!experiment) throw noSuchExperiment();
    const official = await officialScore(this.database, id);
    const { state } = experiment;
    const results = experiment.results;
    if (!endedStates.includes(state)) return { state: 'trials not ended' };
    if (!results) return { state: 'being worked out' };
    const revision = await this.database.revisedResults.findFirst({
      where: { experimentId: id, scoreNumber: official?.number ?? 1 },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
    });
    const diagnosis = revision
      ? await this.database.diagnosis.findUnique({ where: { id: revision.diagnosisId } })
      : null;
    const recordedAtScore =
      revision && official && official.number > 1 && official.results
        ? storedResults.parse(official.results)
        : null;
    const newer = revision?.results ?? official?.results;
    const figures = newer ? storedResults.parse(newer) : null;
    const revised = figures
      ? {
          why: diagnosis?.note ?? official?.reason ?? 'Rescore',
          at: (revision?.at ?? official?.scoredAt)?.toISOString() ?? null,
          awaitingDiagnosis: figures.awaitingDiagnosis,
          countedAsFailures: parseComparisonResult(figures.countedAsFailures),
          leftOut: parseComparisonResult(figures.leftOut),
        }
      : null;
    const plan = planSchema.parse(experiment.plan);
    const { taskSetVersionId } = plan;
    const included =
      official && official.number > 1
        ? Array.from((await scoringTasks(this.database, plan, official)).values(), (v) => v.id)
        : plan.tasks.map((t) => t.taskVersionId);
    const reviews = (await labels(this.database, included, experiment.taskReviews)).filter((r) =>
      included.includes(r.taskVersionId),
    );
    const published = taskSetVersionId
      ? await this.database.taskSetVersion.findUnique({
          where: { id: taskSetVersionId },
          include: { set: true },
        })
      : null;
    return {
      state: 'worked out',
      revised,
      ...(recordedAtScore
        ? {
            recordedAtScore: {
              awaitingDiagnosis: recordedAtScore.awaitingDiagnosis,
              countedAsFailures: parseComparisonResult(recordedAtScore.countedAsFailures),
              leftOut: parseComparisonResult(recordedAtScore.leftOut),
            },
          }
        : {}),
      scoreVersion: official?.number ?? 1,
      excluded: excludedSchema.parse(official?.excluded ?? []),
      changes: changesSchema.parse(official?.changes ?? []),
      limitations: official?.limitations ?? [],
      judgeModelEntryId: official?.judgeModelEntryId ?? null,
      realModel: official?.realModel ?? null,
      taskSetVersionId,
      taskSetName: published?.set.name ?? null,
      taskSetNumber: published?.number ?? null,
      reviews,
      incompleteReviewIds: reviews.filter((r) => unfinished(r.review)).map((r) => r.taskVersionId),
      awaitingDiagnosis: results.awaitingDiagnosis,
      countedAsFailures: parseComparisonResult(results.countedAsFailures),
      leftOut: parseComparisonResult(results.leftOut),
    };
  }

  async spend(projectId: string, id: string) {
    const experiment = await this.findExperiment(projectId, id);
    if (!experiment.lockedAt) throw new ConflictException('The plan is not locked.');
    const report = await spendReport(
      this.database,
      id,
      estimateSchema.nullable().parse(experiment.estimate),
    );
    return { ...report, traceEstimates: await traceEstimates(this.database, experiment) };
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
    return this.readPlan(experiment.plan);
  }

  async taskResults(projectId: string, id: string): Promise<TaskResults> {
    const plan = await this.completedPlan(projectId, id);
    return readTaskResults(this.database, id, plan);
  }

  async saveEvaluated(projectId: string, id: string, actorId: string, input: SaveEvaluated) {
    const { matrix } = await this.completedPlan(projectId, id);
    const resolved = matrix?.cells.find(
      (c) => c.selected && c.configVersionId === input.configVersionId,
    )?.resolved;
    if (!resolved) throw new BadRequestException('Choose a run from this experiment.');
    return this.database.$transaction((tx) =>
      saveEvaluatedConfigs(tx, projectId, id, actorId, input, resolved.contentHash),
    );
  }

  async explore(projectId: string, id: string, pair: ExploratoryPair): Promise<ExploratoryResults> {
    const plan = await this.completedPlan(projectId, id);
    const ids = new Set([plan.baselineId, ...plan.compared.map((one) => one.configVersionId)]);
    const { baselineId, configVersionId } = pair;
    if (
      baselineId === configVersionId ||
      !ids.has(baselineId) ||
      !ids.has(configVersionId) ||
      plannedPairs(plan).some(
        (p) =>
          (p.referenceId === baselineId && p.configVersionId === configVersionId) ||
          (p.referenceId === configVersionId && p.configVersionId === baselineId),
      )
    ) {
      throw new BadRequestException(
        'Choose two different configs in this experiment that were not already compared.',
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
      const { taskReviews } = await this.database.experiment.findUniqueOrThrow({
        where: { id },
        select: { taskReviews: true },
      });
      return {
        exploratory: true,
        reviews: await labels(
          this.database,
          plan.tasks.map((t) => t.taskVersionId),
          taskReviews,
        ),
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

  async readValidity(projectId: string, id: string): Promise<Validity> {
    const experiment = await this.findExperiment(projectId, id);
    return readValidity(this.database, experiment, this.readPlan(experiment.plan));
  }

  /** What the ids of a plan stand for. A new limit never touches a locked one. */
  private async planParts(
    database: Prisma.TransactionClient,
    projectId: string,
    plan: Plan,
    { isDraft, original }: { isDraft: boolean; original?: Plan },
  ): Promise<PlanParts> {
    const [{ taskVersions, ...parts }, limits] = await Promise.all([
      readParts(database, projectId, isDraft, plan),
      isDraft ? this.limits.read(database) : null,
    ]);
    const set = plan.taskSetVersionId
      ? await database.taskSetVersion.findUnique({
          where: {
            id: plan.taskSetVersionId,
            set: {
              projectId,
              ...(isDraft && original ? { archivedAt: null, disabled: false } : {}),
            },
          },
        })
      : null;
    const configProblems: Record<string, string[]> = {};
    if (isDraft && original) {
      const selected = new Set([plan.baselineId, ...plan.compared.map((c) => c.configVersionId)]);
      for (const version of parts.configVersions) {
        if (!selected.has(version.versionId)) continue;
        const issue = await draftProfile(database, projectId, original, version);
        if (issue) configProblems[version.versionId] = [issue.message];
      }
    }
    const byId = new Map(taskVersions.map((v) => [v.versionId, v]));
    const { defaults } = await storedDefaults(database, projectId);
    return {
      executionDefaults: defaults?.execution ?? this.executionDefaults,
      projectDefaults: defaults,
      ...parts,
      configProblems,
      defaultJudgeId: isDraft ? ((await currentJudge(database))?.modelEntryId ?? null) : null,
      tasks: (set?.taskVersionIds ?? []).flatMap((id) => byId.get(id) ?? []),
      limits,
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
    caller: Caller,
  ): Promise<ExperimentAnswer> {
    const stored = isId(id)
      ? await this.database.experiment.findUnique({ where: { id, projectId } })
      : null;
    requireDraftOwner(caller, stored?.ownerId, 'report.edit');
    if (!stored) throw noSuchExperiment();
    if (configChanges.length) checkTarget(caller, 'config.edit', { projectId });
    if (stored.state !== 'draft') throw await this.reasonNotDraft(this.database, projectId, id);
    const original = this.readPlan(stored.plan);
    retainMatrix(original, { name, plan, configChanges });
    plan.prices = await registryPrices(this.database, plan.prices, pricePins(plan));
    await checkPlan(this.database, projectId, plan);
    await checkCap(this.database, projectId, plan.execution.spendingCap);
    const limits = await this.limits.read();
    await checkConfigChanges(this.database, plan, configChanges, limits);
    await this.checkLimits(original, { name, plan, configChanges }, limits);
    await this.database.$transaction(async (transaction) => {
      const locked = await this.lockRow(transaction, projectId, id);
      requireDraftOwner(caller, locked.ownerId, 'report.edit');
      if (locked.state !== 'draft') throw await this.reasonNotDraft(transaction, projectId, id);
      retainMatrix(this.readPlan(locked.plan), { name, plan, configChanges });
      const ids = plannedIds(plan);
      const configs = await readConfigVersions(transaction, {
        id: { in: ids },
        config: { projectId },
      });
      const reasons = [];
      const changes = [...configChanges];
      for (const config of configs) {
        const proposed = changes.find((c) => c.configVersionId === config.versionId);
        if (!proposed) {
          const issue = await draftProfile(transaction, projectId, original, config);
          if (issue && !issue.change)
            throw new BadRequestException(config.name + ' ' + issue.message);
          if (issue?.change) changes.push(issue.change);
        }
        reasons.push(...(await checkConfig(transaction, proposed ?? config)));
      }
      refuseInvalid(reasons);
      if (changes.length) checkTarget(caller, 'config.edit', { projectId });
      const madeFrom = await saveConfigChanges(transaction, changes, caller.id);
      const versions = await readConfigVersions(transaction, {
        id: { in: [...madeFrom].flat() },
      });
      const { count } = await transaction.experiment.updateMany({
        where: { id, projectId, state: 'draft' },
        data: {
          name,
          plan: toJson(withVersions(plan, madeFrom, versions)),
          variable: variableOf(plan.presets),
        },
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
    // Existing versions are immutable. What replaces one is checked with the config change.
    const known = new Set([
      before.baselineId,
      ...before.compared.map(({ configVersionId }) => configVersionId),
      ...configChanges.map(({ configVersionId }) => configVersionId),
    ]);
    const configs = await readPlannedConfigs(this.database, plan);
    const added = findOverLimits(
      plan,
      configs.filter(({ versionId }) => !known.has(versionId)),
      limits,
      before.execution,
    );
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
      `The plan was locked at ${at}, when the run started. Only the spending cap and concurrent trials can still change. Copy the experiment to change anything else.`,
    );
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
    caller: Caller,
  ): Promise<ExperimentAnswer> {
    if (!isId(id)) throw noSuchExperiment();
    await this.database.$transaction(
      async (transaction) => {
        // The plan that is checked is the one that is locked, and only one start gets to it.
        const experiment = await this.lockRow(transaction, projectId, id);
        requireDraftOwner(caller, experiment.ownerId, 'experiment.control');
        if (experiment.state !== 'draft') {
          throw new ConflictException('The run has already started.');
        }
        const original = this.readPlan(experiment.plan);
        const plan = editablePlan(original);
        plan.prices = await registryPrices(transaction, plan.prices, pricePins(plan));
        const parts = await this.planParts(transaction, projectId, plan, {
          isDraft: true,
          original,
        });
        await this.checkReady(transaction, projectId, plan, parts);
        const averages = await readTrialAverages(transaction, projectId, plan);
        await lockPlan(transaction, {
          projectId,
          experimentId: id,
          plan,
          seed,
          estimate: estimatePlan(plan, parts.configVersions, averages, parts),
          startedById: caller.id,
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
    parts: PlanParts,
  ): Promise<void> {
    const { ready, readiness, trialCount } = reviewPlan(plan, parts);
    const set = plan.taskSetVersionId
      ? await database.taskSetVersion.findFirst({
          where: { id: plan.taskSetVersionId, set: { projectId } },
        })
      : null;
    if (plan.tasks.some((t) => !set?.taskVersionIds.includes(t.taskVersionId)))
      throw new ConflictException('Choose tasks from one published version.');
    if (ready && trialCount <= MOST_TRIALS) return;
    readiness.push(...(await checkSaved(database, projectId, plan)).checks);
    const reasons = [
      ...readiness.filter(isObstacle).map(({ text }) => (text.endsWith('.') ? text : `${text}.`)),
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

/** What a page cannot say of a plan by itself: how its tasks were reviewed, and its judge. */
async function checkSaved(
  database: Prisma.TransactionClient,
  projectId: string,
  plan: Plan,
): Promise<{ checks: ReadinessItem[]; limitations: string[] }> {
  const { reviews, blocked, warn, message } = await planReviews(database, projectId, plan.tasks);
  const { required, judge, limitations, oracleConflict } = await planJudge(database, plan);
  if (warn) limitations.push(message);
  const checks: ReadinessItem[] = [];
  if (blocked) checks.push({ state: 'missing', text: message });
  else if (reviews.length > 0 && !warn) checks.push(countReviews(reviews.map((t) => t.review)));
  checks.push(...limitations.map((text) => ({ state: 'warning' as const, text })));
  if (oracleConflict) checks.push({ state: 'blocked', text: oracleConflict });
  if (required && !judge?.eligible) {
    checks.push({ state: 'blocked', text: 'A rubric needs an eligible, calibrated judge.' });
  }
  return { checks, limitations };
}

/** Under a policy that only records an unfinished review, it is still said here. */
function countReviews(reviews: ReviewLabel[]): ReadinessItem {
  const done = reviews.filter(reviewed).length;
  const pending = reviews.filter(unfinished).length;
  const without = reviews.length - done - pending;
  const parts: [number, string][] = [
    [done, 'reviewed'],
    [without, 'set to no review'],
    [pending, 'not finished'],
  ];
  // The first says what is counted, as in "31 tasks reviewed, 1 set to no review".
  const text = parts
    .filter(([count]) => count > 0)
    .map(([count, how], index) => {
      const noun = index > 0 ? '' : count === 1 ? ' task' : ' tasks';
      return `${String(count)}${noun} ${how}`;
    })
    .join(', ');
  return { state: pending > 0 ? 'warning' : 'ready', text };
}

/** All that a plan of a project can name, with every version of every task. */
async function readParts(
  database: Prisma.TransactionClient,
  projectId: string,
  active: boolean,
  plan: Plan,
) {
  const scope = { projectId, ...(active ? { archivedAt: null } : {}) };
  const [configVersions, harnessBuilds, modelEntries, taskVersions] = await Promise.all([
    readConfigVersions(database, {
      config: scope,
      OR: [{ modelConfigVersionId: null }, { id: { in: plannedIds(plan) } }],
    }),
    readHarnessBuilds(database),
    readModelEntries(database),
    readTaskVersions(database, {
      task: active ? availableTask(projectId) : { projectId },
    }),
  ]);
  return { configVersions, harnessBuilds, modelEntries, taskVersions };
}

function pricePins(plan: Plan) {
  return (
    plan.matrix?.cells.flatMap((c) =>
      c.selected && c.resolved ? [c.resolved.modelEntryVersionId] : [],
    ) ?? []
  );
}

function plannedIds({ baselineId, compared }: Plan) {
  return [
    ...(baselineId === null ? [] : [baselineId]),
    ...compared.map(({ configVersionId }) => configVersionId),
  ];
}

/** The config versions that any of the plans name. */
async function readPlannedConfigs(database: Prisma.TransactionClient, ...plans: Plan[]) {
  const ids = plans.flatMap(plannedIds);
  return readConfigVersions(database, { id: { in: ids } });
}

/** The end of a name that would be too long is left out, whole characters at a time. */
function derivedName(kind: 'Copy' | 'Repeat', name: string): string {
  const characters = Array.from(`${kind} of ${name}`);
  while (characters.join('').length > LONGEST_NAME) characters.pop();
  return characters.join('').trim();
}

/** The plan with each config version that a new one was made from replaced by it. */
function withVersions(
  plan: Plan,
  madeFrom: Map<string, string>,
  versions: ConfigVersionAnswer[],
): Plan {
  const versionOf = (id?: string | null) => versions.find(({ versionId }) => versionId === id);
  return {
    ...plan,
    ...(plan.comparisons && {
      comparisons: uniqueComparisons(plan.baselineId, plan.comparisons).map(
        ({ referenceId, configVersionId }) => ({
          referenceId: madeFrom.get(referenceId) ?? referenceId,
          configVersionId: madeFrom.get(configVersionId) ?? configVersionId,
        }),
      ),
    }),
    baselineId: madeFrom.get(plan.baselineId ?? '') ?? plan.baselineId,
    compared: plan.compared.map((one) => {
      const made = versionOf(madeFrom.get(one.configVersionId));
      return made ? nowComparing(one, versionOf(one.configVersionId), made) : one;
    }),
  };
}
