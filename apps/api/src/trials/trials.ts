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
  async start(projectId: string, versions: NewTrial, startedById: string): Promise<{ id: string }> {
    await this.checkVersions(projectId, versions);
    const { id } = await this.plan(projectId, versions, startedById);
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
  ): Promise<void> {
    const [config, task] = await Promise.all([
      this.database.configVersion.findUnique({
        where: { id: configVersionId, config: { projectId } },
        select: { id: true },
      }),
      this.database.taskVersion.findUnique({
        where: { id: taskVersionId, task: { projectId } },
        select: { networkPolicy: true },
      }),
    ]);
    if (!config) throw new NotFoundException('This project has no such config version.');
    if (!task) throw new NotFoundException('This project has no such task version.');

    const reason = reasonTooWide(task.networkPolicy, this.settings.widestNetworkPolicy);
    if (reason !== undefined) {
      throw new ConflictException(`The trial was not started: the task ${reason}.`);
    }
  }

  private async plan(
    projectId: string,
    { configVersionId, taskVersionId }: NewTrial,
    createdById: string,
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
          terms: this.settings.defaultTrialTerms,
          profileVersionId: profileFor(configVersionId, taskVersionId),
          createdById,
        },
        select: { id: true },
      });
    });
  }

  async read(projectId: string, id: string): Promise<TrialAnswer> {
    if (!isId(id)) throw noSuchTrial();
    const { trial, totals } = await this.atOneMoment(async (transaction) => ({
      trial: await transaction.trial.findUnique({
        where: { id, projectId },
        include: {
          modelEntryVersion: { include: withSaver },
          run: { include: { experiment: { select: { id: true, name: true } } } },
          configVersion: { include: { config: true } },
          taskVersion: { include: { task: true } },
          attempts: {
            include: { trace: { orderBy: { position: 'asc' } } },
            orderBy: { number: 'asc' },
          },
          checkResults: { orderBy: { position: 'asc' } },
        },
      }),
      totals: await readCallTotals(transaction, id),
    }));
    if (!trial) throw noSuchTrial();
    const { index, state, run, place, configVersion, taskVersion, attempts, checkResults } = trial;
    const checks = readChecks(taskVersion.checks);
    return {
      id,
      modelEntryVersionId: trial.modelEntryVersionId,
      adapterEntryId: trial.adapterEntryId,
      pairEntryId: trial.pairEntryId,
      modelEntryVersion: trial.modelEntryVersion
        ? describeVersion(trial.modelEntryVersion).content
        : null,
      run: run && { number: run.number, place, experiment: run.experiment },
      index,
      state,
      result: resultOf(state, attempts.at(-1)),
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
      checkResults: checkResults.flatMap(({ position, result }) => {
        const check = checks[position - 1];
        return check ? [{ ...parseCheckResult(result), type: check.type }] : [];
      }),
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
