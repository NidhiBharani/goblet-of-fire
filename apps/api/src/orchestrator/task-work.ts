import { testRubric } from '../reviews/rubric-work.js';
import { PlatformCalls } from '../models/platform-calls.js';
import { reviewWithAi } from '../reviews/ai.js';
import { checkJob } from '../reports/check-reply.js';
import { parseGradeResult, type StartingFile } from '@goblet/contracts';
import { trialTermsSchema } from '../trials/trial.schema.js';
import { filesOmitted } from '../judge/assessments.js';
import { rescore } from './rescore.js';
import { judgeChoice } from '../judge/judge-choice.js';
import { mark } from '../judge/mark.js';
import { calibrate } from '../judge/calibration.js';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { z } from 'zod';
import { Database } from '../database/database.js';
import { toJson } from '../database/to-json.js';
import { RedisConnection, BlockingRedisConnection } from '../redis/redis-connection.js';
import { SETTINGS, type Settings } from '../settings.js';
import { references } from '../tasks/reference.js';
import { validationId, verifiedValidation } from '../tasks/oracle-validation.js';
import { taskTerms } from '../tasks/task-limits.js';
import type { TaskValidationAnswer } from '../tasks/task.schema.js';
import { readContent } from '../tasks/versions.js';
import { PlatformFault } from './internal-call.js';
import { safeReason } from './safe-reason.js';
import { NewMarksRequired, RerunRequired, TrialGrader } from './trial-grader.js';
import { TrialContainers } from './trial-containers.js';

const taskJob = z.object({
  kind: z.enum(['validation', 'calibration', 'rescore', 'ai_review', 'rubric_test']),
  id: z.guid(),
});
type TaskJob = z.infer<typeof taskJob>;
/** Either kind of job on the queue. */
const namedWork = z.object({ kind: z.string(), id: z.string() });
const name = 'task-work';
/** The wait before failed work is first tried again. Each later one is twice as long, to a limit. */
const FIRST_WAIT_MS = 1_000;
const LONGEST_WAIT_MS = 60_000;

@Injectable()
export class TaskWork implements OnApplicationBootstrap {
  private readonly logger = new Logger(TaskWork.name);
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(PlatformCalls) private readonly calls: PlatformCalls,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
    @Inject(BlockingRedisConnection) private readonly blocking: BlockingRedisConnection,
    @Inject(TrialGrader) private readonly grader: TrialGrader,
    @Inject(TrialContainers) private readonly containers: TrialContainers,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  async onApplicationBootstrap() {
    await this.containers.removeSuites();
    const queue = new Queue<TaskJob>(name, { connection: this.redis });
    const worker = new Worker<unknown>(
      name,
      async (job) => {
        const check = checkJob.safeParse(job.data);
        if (check.success) return this.checkReply(check.data);
        const { id, kind } = taskJob.parse(job.data);
        if (kind === 'ai_review')
          return reviewWithAi(this.db, this.calls, this.settings.publicUrl, id);
        if (kind === 'rubric_test') return testRubric(this.db, this.settings, id);
        if (kind === 'rescore') return rescore(this.db, this.settings, this.grader, id);
        if (kind === 'calibration') {
          await calibrate(this.db, this.settings, id);
          return;
        }
        await this.validate(id);
      },
      {
        connection: this.blocking,
        lockDuration: 10000,
        stalledInterval: 5000,
        maxStalledCount: Number.MAX_SAFE_INTEGER,
        settings: {
          backoffStrategy: (failures) =>
            Math.min(FIRST_WAIT_MS * 2 ** (failures - 1), LONGEST_WAIT_MS),
        },
      },
    );
    queue.on('error', () => {
      this.logger.warn('Task queue unavailable.');
    });
    worker.on('error', () => {
      this.logger.warn('Task worker unavailable.');
    });
    worker.on('failed', (job, error) => {
      const { kind, id } = namedWork.safeParse(job?.data).data ?? {
        kind: 'job',
        id: job?.id ?? '',
      };
      this.logger.error(`Task work ${kind} ${id} failed: ${safeReason(error)}`);
    });
    // A job already on the queue, or waiting to be tried again, keeps its place there.
    const enqueue = async (kind: TaskJob['kind'], rows: { id: string }[]) => {
      for (const { id } of rows)
        await queue.add(
          kind,
          { kind, id },
          {
            jobId: `${kind}-${id}`,
            attempts: Number.MAX_SAFE_INTEGER,
            backoff: { type: 'doubling' },
            removeOnComplete: true,
          },
        );
    };
    const dispatch = async () => {
      try {
        const unfinished = {
          where: { state: { in: ['waiting', 'running'] } },
          select: { id: true },
        };
        await enqueue(
          'ai_review',
          await this.db.taskReview.findMany({
            where: { state: 'ai_running' },
            select: { id: true },
          }),
        );
        await enqueue('rubric_test', await this.db.rubricTest.findMany(unfinished));
        await enqueue('rescore', await this.db.scoreVersion.findMany(unfinished));
        await enqueue('calibration', await this.db.judgeCalibration.findMany(unfinished));
        const validations = await this.db.taskValidation.findMany({
          where: unfinished.where,
          select: { versionId: true },
        });
        await enqueue(
          'validation',
          validations.map(({ versionId }) => ({ id: versionId })),
        );
      } catch {
        this.logger.warn('Task work will be dispatched again.');
      } finally {
        setTimeout(() => void dispatch(), 1000);
      }
    };
    await dispatch();
  }
  // Only deterministic checks. Never ask a model or persist a new verdict on a history read.
  private async checkReply({ id, versionId, score }: z.infer<typeof checkJob>) {
    const trial = await this.db.trial.findUniqueOrThrow({
      where: { id },
      include: {
        taskVersion: true,
        attempts: { orderBy: { number: 'desc' }, take: 1 },
        scores: { where: { number: score } },
      },
    });
    const version = await this.db.taskVersion.findFirstOrThrow({
      where: { id: versionId, taskId: trial.taskVersion.taskId },
    });
    const attempt = trial.attempts[0];
    if (!attempt) throw new Error('No saved attempt');
    const stored = trial.scores[0]?.grade;
    try {
      const result = await this.grader.score({ ...attempt, ending: null, reason: null }, version, {
        trialId: id,
        projectId: trial.projectId,
        terms: trialTermsSchema.parse(trial.terms),
        filesOmitted: filesOmitted(trial.leftOut),
        previous: stored ? parseGradeResult(stored) : null,
        scoring: null,
        passMark: null,
      });
      return result.ending;
    } catch (error) {
      if (error instanceof RerunRequired) return 'rerun';
      if (error instanceof NewMarksRequired) return 'rescore';
      throw error;
    }
  }
  private async validate(versionId: string) {
    const [claimed] = await this.db.taskValidation.updateManyAndReturn({
      where: { versionId, state: { in: ['waiting', 'running'] } },
      data: { state: 'running' },
      select: { oracle: true },
    });
    if (!claimed) return;
    const oracle = claimed.oracle === null ? null : verifiedValidation.parse(claimed.oracle);
    const version = await this.db.taskVersion.findUniqueOrThrow({
      where: { id: versionId },
      include: { task: true },
    });
    const task = readContent(version);
    const selected =
      !oracle && [...task.steps, task].some((a) => a.criteria.length)
        ? await judgeChoice(this.db)
        : null;
    const context = {
      projectId: version.task.projectId,
      purpose: 'rubric_test' as const,
      workId: versionId,
    };
    const terms = taskTerms(this.settings.defaultTrialTerms, version.limits);
    const checks: TaskValidationAnswer['checks'] = [];
    for (const { step, content } of references(task)) {
      const { answer, criteria } = content;
      const judge = criteria.length ? selected : null;
      const marksFor = (id: string, reply: string, files: StartingFile[] = []) =>
        oracle
          ? { rubric: oracle.rubrics[id], judgeCalibrated: false }
          : judge && mark(this.db, this.settings, judge, context, content, reply, files);
      const judgeUnavailable = oracle
        ? 'The saved Oracle marks are missing.'
        : judge
          ? 'The judge returned no usable marks.'
          : 'Choose an approved judge.';
      for (const reference of [true, false]) {
        const marking = criteria.length
          ? await marksFor(
              validationId(step, reference ? 'reference' : 'empty'),
              reference ? (answer.finalAnswer ?? '') : '',
              reference ? answer.files : [],
            )
          : null;
        const result =
          criteria.length && !marking?.rubric
            ? null
            : await this.grader.evaluateAssessment(
                content,
                reference
                  ? {
                      final_answer: answer.finalAnswer,
                      changed_files: answer.files,
                      removed_files: answer.removedFiles,
                    }
                  : { final_answer: null, changed_files: [], removed_files: [] },
                terms,
                marking?.rubric,
              );
        const unavailable =
          result instanceof PlatformFault ? result.message : !result ? judgeUnavailable : null;
        const grade = result instanceof PlatformFault ? null : result;
        const passed =
          grade &&
          grade.passed === reference &&
          !grade.checks.some((c) => c.outcome === 'could_not_run');
        checks.push({
          ...(step ? { step } : {}),
          name: reference ? 'reference_solution' : 'untouched_workspace',
          outcome: unavailable ? 'not_run' : passed ? 'passed' : 'failed',
          detail:
            unavailable ??
            (reference
              ? 'The reference solution must pass.'
              : 'The untouched workspace must fail.'),
          grade,
          ...(criteria.length ? { judgeCalibrated: marking?.judgeCalibrated ?? false } : {}),
        });
      }
      if (criteria.length) {
        for (const good of [true, false]) {
          const examples = good ? answer.goodReplies : answer.badReplies;
          const name = good ? 'good_replies' : 'bad_replies';
          const results = [];
          for (const [index, reply] of examples.entries())
            results.push(await marksFor(validationId(step, good ? 'good' : 'bad', index), reply));
          const unmarked = results.some((r) => !r?.rubric);
          const passed = results.length > 0 && results.every((r) => r?.rubric?.passed === good);
          checks.push({
            ...(step ? { step } : {}),
            name,
            outcome: unmarked ? 'not_run' : passed ? 'passed' : 'failed',
            detail:
              unmarked || (!judge && !oracle)
                ? judgeUnavailable
                : passed
                  ? `Every ${good ? 'good reply passed' : 'bad reply failed'}.`
                  : good
                    ? 'Give at least one good reply. All must pass.'
                    : 'Give at least one bad reply. All must fail.',
            grade: null,
            judgeCalibrated: !!judge?.eligible && results.every((r) => r?.judgeCalibrated),
          });
        }
      }
    }
    const state =
      checks.length && checks.every((c) => c.outcome === 'passed') ? 'passed' : 'failed';
    await this.db.taskValidation.updateMany({
      where: { versionId, state: 'running' },
      data: { state, checks: checks.map(toJson) },
    });
  }
}
