import { versionLabel } from '../reviews/labels.js';
import { reviewsSchema } from '../reviews/label.schema.js';
import { officialScore } from '../judge/score-versions.js';
import { judgeChoice, requireJudge } from '../judge/judge-choice.js';
import { taskTerms } from '../tasks/task-limits.js';
import { isGradeResult } from '@goblet/contracts';
import { z } from 'zod';
import { trialVersions } from '../capabilities/check-config.js';
import { describeVersion, withSaver } from '../models/versions.js';
import { trialProfiles } from '../configs/lock-profiles.js';
import {
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { parseCheckResult, parseTraceEvent, parseTrialOutput } from '@goblet/contracts';
import { Database } from '../database/database.js';
import type { Attempt, Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { SETTINGS, type Settings } from '../settings.js';
import { readChecks } from '../tasks/task-content.js';
import { reasonTooWide } from '../tasks/widest-policy.js';
import { awaitsGrading } from './awaits-grading.js';
import { readCallTotals } from './call-totals.js';
import { TrialQueue } from './trial-queue.js';
import { TrialStates } from './trial-states.js';
import {
  networkUseSchema,
  trialTermsSchema,
  type NewTrial,
  type Progress,
  type TrialAnswer,
  type TrialResult,
  type TrialState,
} from './trial.schema.js';

@Injectable()
export class Trials {
  private readonly logger = new Logger(Trials.name);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(TrialQueue) private readonly queue: TrialQueue,
    @Inject(TrialStates) private readonly states: TrialStates,
  ) {}

  /** Makes a trial of two versions of the project and queues it. Throws the reason when it cannot. */
  async start(
    projectId: string,
    versions: NewTrial,
    startedById: string,
    pilot = false,
  ): Promise<{ id: string }> {
    const terms = await this.checkVersions(projectId, versions, pilot);
    const { id } = await this.plan(projectId, versions, startedById, terms, pilot);
    try {
      await this.queue.add(id);
    } catch (error) {
      // Nothing would ever run it. It has no attempt yet, so nothing is lost with it.
      await this.database.trial.deleteMany({ where: { id, state: 'planned' } });
      this.logger.error(`Cannot queue a trial: ${String(error)}`);
      throw new ServiceUnavailableException({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        message: 'The trial was not started: Redis, which holds the queue, is not reachable.',
        notReachable: 'redis',
      });
    }
    // The orchestrator may already have taken it further.
    await this.states.move(id, 'planned', 'queued');
    return { id };
  }

  private async checkVersions(
    projectId: string,
    { configVersionId, taskVersionId }: NewTrial,
    pilot: boolean,
  ) {
    const [config, task] = await Promise.all([
      this.database.configVersion.findUnique({
        where: { id: configVersionId, config: { projectId } },
        select: { id: true },
      }),
      this.database.taskVersion.findUnique({
        where: { id: taskVersionId, task: { projectId } },
        select: { criteria: true, networkPolicy: true, limits: true, sessions: true, state: true },
      }),
    ]);
    if (!config) throw new NotFoundException('This project has no such config version.');
    if (!task) throw new NotFoundException('This project has no such task version.');

    if (!pilot && Array.isArray(task.criteria) && task.criteria.length)
      requireJudge(await judgeChoice(this.database));
    if (Array.isArray(task.sessions) && task.sessions.length > 1)
      throw new ConflictException('Running several sessions needs TSK-03.');
    if (!pilot && !['accepted', 'not_reviewed', 'replaced'].includes(task.state?.state ?? ''))
      throw new ConflictException('The task is not ready.');
    const reason = reasonTooWide(task.networkPolicy, this.settings.widestNetworkPolicy);
    if (reason !== undefined) {
      throw new ConflictException(`The trial was not started: the task ${reason}.`);
    }
    return taskTerms(this.settings.defaultTrialTerms, task.limits);
  }

  private async plan(
    projectId: string,
    { configVersionId, taskVersionId }: NewTrial,
    createdById: string,
    terms: Settings['defaultTrialTerms'],
    pilot: boolean,
  ): Promise<{ id: string }> {
    return this.database.$transaction(async (transaction) => {
      // Starts of the same task version take turns, so no two get the same index.
      await transaction.$queryRaw`
        SELECT "id" FROM "TaskVersion" WHERE "id" = ${taskVersionId}::uuid FOR NO KEY UPDATE`;
      const { _max: last } = await transaction.trial.aggregate({
        where: { configVersionId, taskVersionId, runId: null },
        _max: { index: true },
      });
      const index = (last.index ?? 0) + 1;
      const profileFor = await trialProfiles(
        transaction,
        projectId,
        [configVersionId],
        [taskVersionId],
      );
      return transaction.trial.create({
        data: {
          ...(await trialVersions(transaction, configVersionId)),
          projectId,
          configVersionId,
          taskVersionId,
          index,
          terms,
          profileVersionId: profileFor(configVersionId, taskVersionId),
          createdById,
          pilot,
        },
        select: { id: true },
      });
    });
  }

  async read(projectId: string, id: string, answers = false): Promise<TrialAnswer> {
    if (!isId(id)) throw noSuchTrial();
    const { trial, totals, score, gradedVersion, judgeCalls } = await this.atOneMoment(
      async (transaction) => {
        const trial = await transaction.trial.findUnique({
          where: { id, projectId },
          include: {
            modelEntryVersion: { include: withSaver },
            run: {
              include: { experiment: { select: { id: true, name: true, taskReviews: true } } },
            },
            configVersion: { include: { config: true } },
            taskVersion: { include: { task: true, state: true } },
            attempts: {
              include: { trace: { orderBy: { position: 'asc' } } },
              orderBy: { number: 'asc' },
            },
          },
        });
        const official = trial?.run
          ? await officialScore(transaction, trial.run.experiment.id)
          : null;
        const number = official?.number ?? 1;
        const score = await transaction.trialScore.findUnique({
          where: { trialId_number: { trialId: id, number } },
        });
        const gradedVersion =
          score && score.taskVersionId !== trial?.taskVersionId
            ? await transaction.taskVersion.findUniqueOrThrow({
                where: { id: score.taskVersionId },
              })
            : trial?.taskVersion;
        const judgeCalls = score?.judgeModelEntryId
          ? await transaction.platformModelCall.findMany({
              where: { trialId: id, workId: score.scoreVersionId, purpose: 'judge' },
              select: { costUsd: true },
            })
          : [];
        return {
          trial,
          score,
          gradedVersion,
          judgeCalls,
          totals: await readCallTotals(transaction, id),
        };
      },
    );
    if (!trial) throw noSuchTrial();
    const { index, state, run, place, configVersion, taskVersion, attempts } = trial;
    const checks = readChecks(gradedVersion?.checks ?? taskVersion.checks);
    const stored: unknown = score?.grade;
    const results = stored ? z.object({ checks: z.array(z.unknown()) }).parse(stored).checks : [];
    const checkResults = results.flatMap((r, i) => {
      const check = checks[i];
      const result = parseCheckResult(r);
      if (!answers && check?.type === 'unit_tests') result.found = null;
      return check ? [{ ...result, type: check.type }] : [];
    });
    const grade = isGradeResult(stored)
      ? {
          ...stored,
          checks: stored.checks.map((r, i) =>
            !answers && checks[i]?.type === 'unit_tests' ? { ...r, found: null } : r,
          ),
          test_runs: stored.test_runs.map((run) => (answers ? run : { ...run, output: '' })),
        }
      : undefined;
    return {
      id,
      modelEntryVersionId: trial.modelEntryVersionId,
      pilot: trial.pilot,
      review:
        reviewsSchema
          .nullish()
          .parse(run?.experiment.taskReviews)
          ?.find((r) => r.taskVersionId === taskVersion.id)?.review ??
        versionLabel(taskVersion.source, taskVersion.task.reviewMode, taskVersion.state),
      adapterEntryId: trial.adapterEntryId,
      pairEntryId: trial.pairEntryId,
      modelEntryVersion: trial.modelEntryVersion
        ? describeVersion(trial.modelEntryVersion).content
        : null,
      run: run && {
        number: run.number,
        place,
        experiment: { id: run.experiment.id, name: run.experiment.name },
      },
      index,
      state,
      result: score?.ending ?? resultOf(state, attempts.at(-1)),
      ...(score && score.number > 1
        ? { scoreVersion: score.number, scoredTaskVersionId: score.taskVersionId }
        : {}),
      terms: trialTermsSchema.nullable().parse(trial.terms),
      networkPolicy: trial.networkPolicy,
      allowedDomains: trial.allowedDomains,
      profileVersionId: trial.profileVersionId,
      config: {
        versionId: configVersion.id,
        name: configVersion.config.name,
        number: configVersion.number,
      },
      task: {
        versionId: taskVersion.id,
        name: taskVersion.task.name,
        number: taskVersion.number,
      },
      totals: totals.ofTrial,
      attempts: attempts.map((attempt) => ({
        number: attempt.number,
        startedAt: attempt.startedAt?.toISOString() ?? null,
        state: attempt.state,
        ending: attempt.ending,
        reason: attempt.reason,
        output: attempt.output === null ? null : describeOutput(attempt.output),
        networkUse: networkUseSchema.nullable().parse(attempt.networkUse),
        totals: totals.ofAttempt(attempt.id),
        trace: attempt.trace.map(({ event }) => ({ ...parseTraceEvent(event) })),
      })),
      checkResults,
      ...(score?.judgeModelEntryId
        ? {
            judgeCalls: judgeCalls.length,
            judgeCostUsd: judgeCalls.some((c) => c.costUsd === null)
              ? null
              : judgeCalls.reduce((s, c) => s + (c.costUsd?.toNumber() ?? 0), 0),
            judgeModelEntryId: score.judgeModelEntryId,
            realModel: score.realModel,
          }
        : {}),
      ...(grade ? { grade } : {}),
    };
  }

  /** Where a trial is, without what it holds. */
  async readProgress(projectId: string, id: string): Promise<Progress> {
    if (!isId(id)) throw noSuchTrial();
    const trial = await this.atOneMoment((transaction) =>
      transaction.trial.findUnique({
        where: { id, projectId },
        select: {
          state: true,
          attempts: {
            include: { _count: { select: { trace: true } } },
            omit: { output: true, networkUse: true },
            orderBy: { number: 'desc' },
            take: 1,
          },
        },
      }),
    );
    if (!trial) throw noSuchTrial();
    const [last] = trial.attempts;
    return {
      state: trial.state,
      result: resultOf(trial.state, last),
      attempt: last?.number ?? null,
      traceEvents: last?._count.trace ?? 0,
    };
  }

  /**
   * Reading a trial is several queries. All must see one moment, or one that is being graded could
   * have its result and not yet its state. Prisma opens no transaction for a list of one.
   */
  private async atOneMoment<T>(
    read: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.database.$transaction(read, { isolationLevel: 'RepeatableRead' });
  }
}

/** The trial's result. It is null until the trial is over, and for one that was cancelled. */
function resultOf(
  state: TrialState,
  last: Pick<Attempt, 'state' | 'ending'> | undefined,
): TrialResult | null {
  // A trial that waits for another attempt has no result yet, whatever its last one ended with.
  const ended =
    state !== 'planned' && state !== 'queued' && state !== 'running' && state !== 'cancelled';
  return ended && last && !awaitsGrading(last) ? last.ending : null;
}

function noSuchTrial(): NotFoundException {
  return new NotFoundException('This project has no such trial.');
}

function describeOutput(stored: unknown): TrialAnswer['attempts'][number]['output'] {
  const { final_answer, changed_files, removed_files } = parseTrialOutput(stored);
  return { finalAnswer: final_answer, changedFiles: changed_files, removedFiles: removed_files };
}
