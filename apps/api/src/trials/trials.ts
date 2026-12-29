import { describeChanges, stepChanges, workspaceBefore } from './step-changes.js';
import { profileSelection, recordedProfile } from '../profiles/versions.js';
import { platformCost } from '../experiments/priced-calls.js';
import { adapterSchema } from '../capabilities/capabilities.schema.js';
import { admitSpend } from '../experiments/project-budget.js';
import { backfill, timeline } from './classify.js';
import { effectiveResult, resultFields } from './effective-result.js';
import {
  type TrialScoring,
  categorySchema,
  diagnosisSchema,
  labelSchema,
  leftOutSchema,
} from './failures.schema.js';
import { configSettingsSchema, harnessSettingsSchema } from '../configs/config.schema.js';
import { rubrics } from '../judge/assessments.js';
import { availableTask, readContent } from '../tasks/versions.js';
import { versionLabel } from '../reviews/labels.js';
import { reviewsSchema } from '../reviews/label.schema.js';
import { officialScore, trialScoring } from '../judge/score-versions.js';
import { judgeChoice, requireJudge } from '../judge/judge-choice.js';
import { taskTerms } from '../tasks/task-limits.js';
import { isGradeResult, type Check, type GradeResult } from '@goblet/contracts';
import { trialVersions, materializeConfig, resolveConfig } from '../configs/resolve-config.js';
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
import { parseTraceEvent, parseTrialOutput } from '@goblet/contracts';
import { Database } from '../database/database.js';
import { type Attempt, Prisma } from '../generated/prisma/client.js';
import { isId } from '../is-id.js';
import { SETTINGS, type Settings } from '../settings.js';
import type { VersionContent } from '../tasks/task.schema.js';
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

const componentPin = {
  id: true,
  number: true,
  configId: true,
  config: { select: { name: true } },
} as const;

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
    versions: NewTrial & { memoryPilot?: true },
    startedById: string,
    pilot = false,
  ): Promise<{ id: string }> {
    await admitSpend(this.database, projectId);
    const { taskVersionId, memoryPilot } = versions;
    const terms = await this.checkTask(projectId, taskVersionId, pilot);
    const planned = { ...terms, ...(memoryPilot ? { memoryPilot } : {}) };
    const { id } = await this.database.$transaction(async (tx) => {
      let configVersionId;
      if ('configVersionId' in versions) {
        const config = await tx.configVersion.findUnique({
          where: {
            id: versions.configVersionId,
            modelConfigVersionId: null,
            config: { projectId, archivedAt: null },
          },
          select: { id: true },
        });
        if (!config) throw new NotFoundException('This project has no such config version.');
        configVersionId = config.id;
      } else {
        const resolved = await resolveConfig(tx, projectId, {
          modelConfigVersionId: versions.modelConfigVersionId,
          harnessConfigVersionId: versions.harnessConfigVersionId,
          ...(memoryPilot ? { overrides: { memoryMode: 'off', seedMemoryVersionId: null } } : {}),
        });
        configVersionId = (await materializeConfig(tx, projectId, startedById, resolved)).id;
      }
      return this.planOutsideRun(
        tx,
        projectId,
        { configVersionId, taskVersionId },
        startedById,
        planned,
        null,
        pilot,
      );
    });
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

  private async checkTask(projectId: string, taskVersionId: string, pilot: boolean) {
    const task = await this.database.taskVersion.findUnique({
      where: { id: taskVersionId, task: availableTask(projectId) },
      include: { state: true },
    });
    if (!task) throw new NotFoundException('This project has no such task version.');

    if (!pilot && rubrics(readContent(task)).length) requireJudge(await judgeChoice(this.database));
    if (!pilot && !['accepted', 'not_reviewed', 'replaced'].includes(task.state?.state ?? ''))
      throw new ConflictException('The task is not ready.');
    const reason = reasonTooWide(task.networkPolicy, this.settings.widestNetworkPolicy);
    if (reason !== undefined) {
      throw new ConflictException(`The trial was not started: the task ${reason}.`);
    }
    return taskTerms(this.settings.defaultTrialTerms, task.limits);
  }

  async planOutsideRun(
    transaction: Prisma.TransactionClient,
    projectId: string,
    { configVersionId, taskVersionId }: { configVersionId: string; taskVersionId: string },
    createdById: string,
    terms: TrialAnswer['terms'],
    crossCheckId: string | null = null,
    pilot = false,
  ): Promise<{ id: string }> {
    // Starts of the same task version take turns, so no two get the same index.
    await transaction.$queryRaw`
        SELECT "id" FROM "TaskVersion" WHERE "id" = ${taskVersionId}::uuid FOR NO KEY UPDATE`;
    // Standalone starts get separate snapshots but share their repetition counter.
    const selection = await transaction.configVersion.findUniqueOrThrow({
      where: { id: configVersionId, config: { projectId } },
      select: { modelConfigVersionId: true, harnessConfigVersionId: true, contentHash: true },
    });
    const { _max: last } = await transaction.trial.aggregate({
      where: {
        ...(selection.modelConfigVersionId ? { configVersion: selection } : { configVersionId }),
        taskVersionId,
        runId: null,
      },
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
        crossCheckId,
        terms: terms ?? this.settings.defaultTrialTerms,
        profileVersionId: profileFor(configVersionId, taskVersionId),
        createdById,
        pilot,
      },
      select: { id: true },
    });
  }

  async read(
    projectId: string,
    id: string,
    answers = false,
    scoring: TrialScoring = {},
  ): Promise<TrialAnswer> {
    if (!isId(id)) throw noSuchTrial();
    const { trial, totals, score, gradedVersion, judgeCalls } = await this.atOneMoment(
      async (transaction) => {
        const trial = await transaction.trial.findUnique({
          where: { id, projectId },
          include: {
            adapterEntry: { select: { entry: true } },
            labels: { orderBy: [{ at: 'desc' }, { id: 'desc' }] },
            diagnoses: { orderBy: { number: 'desc' } },
            crossChecks: { orderBy: { at: 'desc' } },
            modelEntryVersion: { include: withSaver },
            run: {
              include: { experiment: { select: { id: true, name: true, taskReviews: true } } },
            },
            configVersion: {
              include: {
                config: true,
                harnessBuild: { select: { name: true, version: true } },
                modelConfigVersion: { select: componentPin },
                harnessConfigVersion: { select: componentPin },
              },
            },
            profileVersion: profileSelection,
            taskVersion: { include: { task: true, state: true } },
            attempts: {
              include: { trace: { orderBy: { position: 'asc' } } },
              orderBy: { number: 'asc' },
            },
          },
        });
        const { version, cutoff } = trial?.run
          ? await trialScoring(transaction, trial.run.experiment.id, scoring)
          : { version: null, cutoff: false };
        const number = version?.number ?? 1;
        if (trial && cutoff)
          trial.diagnoses = trial.diagnoses.filter((d) =>
            cutoff instanceof Date ? d.at <= cutoff : !d.afterCompletion,
          );
        const score = await transaction.trialScore.findUnique({
          where: { trialId_number: { trialId: id, number } },
        });
        if (
          trial &&
          !trial.labels.length &&
          resultOf(trial.state, trial.attempts.at(-1))?.startsWith('failed_')
        ) {
          await backfill(transaction, id);
          trial.labels = await transaction.failureLabel.findMany({ where: { trialId: id } });
        }
        const gradedVersion =
          score && score.taskVersionId !== trial?.taskVersionId
            ? await transaction.taskVersion.findUniqueOrThrow({
                where: { id: score.taskVersionId },
              })
            : trial?.taskVersion;
        const judgeCalls = score?.judgeModelEntryId
          ? await platformCost(
              transaction,
              Prisma.sql`"trialId"=${id}::uuid AND "workId" IS NOT DISTINCT FROM ${score.scoreVersionId}::uuid AND purpose='judge'`,
            )
          : { calls: 0, usd: 0 };
        return {
          trial,
          score,
          gradedVersion,
          judgeCalls,
          totals: await readCallTotals(transaction, id, trial?.run?.experiment.id),
        };
      },
    );
    if (!trial) throw noSuchTrial();
    const { index, state, run, place, configVersion, taskVersion, profileVersion, attempts } =
      trial;
    const original = readContent(taskVersion);
    const content =
      gradedVersion && gradedVersion.id !== taskVersion.id ? readContent(gradedVersion) : original;
    const leftOut = leftOutSchema.parse(trial.leftOut);
    const files = leftOut.some((item) => item.what === 'changed_files')
      ? null
      : original.startingFiles;
    const rules = [
      ...content.steps.map((rule, index) => ({ step: index + 1, rule })),
      ...(content.checks.length || content.criteria.length ? [{ step: null, rule: content }] : []),
    ];
    const stored = isGradeResult(score?.grade) ? score.grade : undefined;
    const rows = rules.map(({ step, rule }) => {
      const entry = stored?.assessments?.find((a) => a.step === step);
      const grade = entry?.grade ? visibleGrade(entry.grade, rule.checks, answers) : null;
      return { step, rule, entry, grade };
    });
    const assessments = rows.map(({ step, rule, grade }) => ({
      step,
      ...assessmentDetails(rule, grade, answers),
    }));
    const checkResults = assessments.flatMap((a) => a.checks);
    const grade = stored
      ? {
          ...visibleGrade(
            stored,
            rows.flatMap((row) => (row.grade ? row.rule.checks : [])),
            answers,
          ),
          assessments: rows.flatMap(({ entry, grade }) => (entry ? [{ ...entry, grade }] : [])),
        }
      : undefined;
    const primary = rules.length === 1 ? (rules[0]?.rule ?? content) : content;
    const last = attempts.at(-1);
    const result = effectiveResult(resultOf(state, last), score, trial.diagnoses[0]);
    const labels = trial.labels.map((l) => labelSchema.parse({ ...l, at: l.at.toISOString() }));
    const category =
      labels.find((l) => l.source === 'person') ?? labels.find((l) => l.source === 'rule');
    const memory = trial.adapterEntry
      ? adapterSchema.parse(trial.adapterEntry.entry).settings['memory_mode']
      : undefined;
    const { modelConfigVersion: model, harnessConfigVersion: harness } = configVersion;
    return {
      memoryUnavailable:
        memory?.support === 'no' ? memory.reason || 'This harness has no memory.' : null,
      effectiveResult: result,
      settings: configSettingsSchema.parse(configVersion.settings),
      ...(harness
        ? { harnessSettings: harnessSettingsSchema.parse(configVersion.harnessSettings) }
        : {}),
      category: result?.startsWith('failed_')
        ? categorySchema.parse(category?.category ?? 'unknown')
        : null,
      labels,
      suggestion: labels.find((l) => l.source === 'suggestion') ?? null,
      diagnoses: trial.diagnoses.map((d) =>
        diagnosisSchema.parse({ ...d, at: d.at.toISOString() }),
      ),
      crossChecks: trial.crossChecks.map(({ id, hypothesis, startedById, at }) => ({
        id,
        hypothesis,
        startedById,
        at: at.toISOString(),
      })),
      crossCheckId: trial.crossCheckId,
      leftOut,
      grading: {
        checks: checkResults,
        assessments,
        criteria: assessments.flatMap((a) => a.criteria),
        ...(answers ? { answer: primary.answer } : {}),
        rule: grade?.scoring ?? primary.scoring,
        score: grade?.score ?? null,
        passMark: grade?.pass_mark ?? null,
        fault:
          result?.startsWith('not_scored') || result === 'failed_awaiting_diagnosis'
            ? (trial.diagnoses[0]?.note ?? score?.reason ?? last?.reason ?? null)
            : null,
        reason: score ? score.reason : (last?.reason ?? null),
        attempts: attempts.map(({ number, ending, reason }) => ({ number, ending, reason })),
      },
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
      result,
      ...(score && score.number > 1
        ? { scoreVersion: score.number, scoredTaskVersionId: score.taskVersionId }
        : {}),
      terms: trialTermsSchema.nullable().parse(trial.terms),
      networkPolicy: trial.networkPolicy,
      allowedDomains: trial.allowedDomains,
      harness: configVersion.harnessBuild,
      profileVersionId: trial.profileVersionId,
      // Historical configs could select a different version for every task.
      profile: recordedProfile(profileVersion),
      config: {
        versionId: configVersion.id,
        name: configVersion.config.name,
        number: configVersion.number,
        ...(model && harness
          ? {
              modelConfigVersionId: model.id,
              harnessConfigVersionId: harness.id,
              modelConfigId: model.configId,
              harnessConfigId: harness.configId,
              modelConfigName: model.config.name,
              harnessConfigName: harness.config.name,
              modelConfigNumber: model.number,
              harnessConfigNumber: harness.number,
            }
          : {}),
      },
      task: {
        versionId: taskVersion.id,
        name: taskVersion.task.name,
        steps: original.steps.map(({ prompt, session, resetWorkspace }) => ({
          prompt,
          session,
          resetWorkspace,
        })),
        number: taskVersion.number,
      },
      totals: totals.ofTrial,
      attempts: attempts.map((attempt) => ({
        number: attempt.number,
        startedAt: attempt.startedAt?.toISOString() ?? null,
        state: attempt.state,
        ending: attempt.ending,
        reason: attempt.reason,
        output: attempt.output === null ? null : describeOutput(attempt.output, files),
        networkUse: networkUseSchema.nullable().parse(attempt.networkUse),
        totals: totals.ofAttempt(attempt.id),
        ...timeline(
          attempt.trace.map((t) => parseTraceEvent(t.event)),
          attempt.state !== 'running',
        ),
        trace: attempt.trace.map(({ event }) => ({ ...parseTraceEvent(event) })),
      })),
      checkResults,
      ...(score?.judgeModelEntryId
        ? {
            judgeCalls: judgeCalls.calls,
            judgeCostUsd: judgeCalls.usd,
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
    const trial = await this.atOneMoment(async (transaction) => {
      const run = await transaction.run.findFirst({
        where: { trials: { some: { id, projectId } } },
        select: { experimentId: true },
      });
      const version = run ? await officialScore(transaction, run.experimentId) : null;
      return transaction.trial.findUnique({
        where: { id, projectId },
        select: {
          ...resultFields(version?.number ?? 1),
          state: true,
          attempts: {
            include: { _count: { select: { trace: true } } },
            omit: { output: true, networkUse: true, stepGrades: true },
            orderBy: { number: 'desc' },
            take: 1,
          },
        },
      });
    });
    if (!trial) throw noSuchTrial();
    const [last] = trial.attempts;
    return {
      state: trial.state,
      result: effectiveResult(resultOf(trial.state, last), trial.scores[0], trial.diagnoses[0]),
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

function describeOutput(
  stored: unknown,
  startingFiles: VersionContent['startingFiles'] | null,
): TrialAnswer['attempts'][number]['output'] {
  const { final_answer, changed_files, removed_files, steps } = parseTrialOutput(stored);
  return {
    finalAnswer: final_answer,
    changedFiles: changed_files,
    removedFiles: removed_files,
    steps: (steps ?? []).map((step) => {
      const delta = startingFiles && stepChanges(step, startingFiles);
      return {
        position: step.position,
        status: step.status,
        prompt: startingFiles ? (step.prompt ?? null) : null,
        finalAnswer: step.final_answer,
        changes:
          delta && describeChanges(workspaceBefore(step), delta.changed_files, delta.removed_files),
      };
    }),
  };
}

/** Hidden suite output can occur in both the summary and an individual assessment. */
function visibleGrade(grade: GradeResult, checks: Check[], answers: boolean): GradeResult {
  return {
    ...grade,
    assessments: [],
    checks: grade.checks.map((r, i) =>
      !answers && checks[i]?.type === 'unit_tests' ? { ...r, found: null } : r,
    ),
    test_runs: grade.test_runs.map((run) => (answers ? run : { ...run, output: '' })),
  };
}

function assessmentDetails(
  rule: Pick<VersionContent, 'checks' | 'criteria' | 'answer'>,
  grade: GradeResult | null,
  answers: boolean,
) {
  return {
    checks:
      grade?.checks.flatMap((result, i) => {
        const check = rule.checks[i];
        return check ? [{ ...result, type: check.type }] : [];
      }) ?? [],
    criteria: rule.criteria.map(({ id, text, weight, required, passExample, failExample }) => ({
      id,
      text,
      weight,
      required,
      ...(answers ? { passExample, failExample } : {}),
      ...grade?.rubric_result?.marks.find((m) => m.id === id),
    })),
    ...(answers ? { answer: rule.answer } : {}),
  };
}
