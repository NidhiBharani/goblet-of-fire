import { Inspection } from './inspection.js';
import { Database } from '../database/database.js';
import { planSchema } from '../experiments/plan.js';
import { needsFiles } from '../judge/assessments.js';
import { judgeChoice } from '../judge/judge-choice.js';
import { mark } from '../judge/mark.js';
import { sameRealModel } from '../models/versions.js';
import type { ScoreVersion } from '../generated/prisma/client.js';
import { z } from 'zod';
import type { VersionContent } from '../tasks/task.schema.js';
import type {
  RubricResult,
  StepOutput,
  TrialOutput,
  AssessmentResult,
  AggregateRequest,
} from '@goblet/contracts';
import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  parseGradeResult,
  isGradeResult,
  parseTrialOutput,
  type Check,
  type GradeRequest,
  type GradeResult,
} from '@goblet/contracts';
import { toJson } from '../database/to-json.js';
import type { Attempt, TaskVersion, TrialResult } from '../generated/prisma/client.js';
import { SETTINGS, type Settings } from '../settings.js';
import { readContent } from '../tasks/versions.js';
import { TrialContainers } from './trial-containers.js';
import { limitsUnder } from './attempt-limits.js';
import { stepChanges, workspaceAfter, workspaceBefore } from '../trials/step-changes.js';
import { TrialStates } from '../trials/trial-states.js';
import type { TrialTerms } from '../trials/trial.schema.js';
import { callInternal, PlatformFault } from './internal-call.js';

/** The wait before the grading is first tried again. Each later one is twice as long, to a limit. */
const FIRST_WAIT_MS = 5_000;
const LONGEST_WAIT_MS = 60_000;

/** Scoring a different path cannot make the missing steps appear. */
export class RerunRequired extends Error {
  constructor() {
    super('A required step or its evidence is missing. Rerun this task.');
  }
}

/** A history read may refresh checks, but only an explicit rescore may request new marks. */
export class NewMarksRequired extends Error {}

// Trusted marks live only on the attempt. Nothing in the runner's output can supply them.
const assessed = z.object({
  grade: z.custom<GradeResult>(isGradeResult).nullable(),
  fault: z.string().nullable(),
  judgeModelEntryId: z.string().nullable(),
  realModel: z.string().nullable(),
});
const cachedGrades = z.record(z.string(), assessed);
type Assessed = z.infer<typeof assessed>;
interface Scoring {
  projectId: string;
  trialId: string;
  scoring: ScoreVersion | null;
  passMark: number | null;
  terms: TrialTerms;
  /** A history refresh can reuse marks, never make paid calls. */
  previous?: GradeResult | null;
  filesOmitted?: boolean;
}

/** A named file can still prove presence or absence when the runner could not save its text. */
function needsOmittedContent(check: Check, step: StepOutput) {
  return step.changed_files.some(({ path, content, omitted, sha256 }) => {
    if (content !== null) return false;
    if (check.type === 'unit_tests') return true;
    if (omitted === 'not_text') return false;
    switch (check.type) {
      case 'file_content_equals':
      case 'file_content_contains':
      case 'file_json_equals':
        return path === check.path;
      case 'only_changed':
        return (
          !sha256 &&
          !check.paths.includes(path) &&
          workspaceBefore(step).some((file) => file.path === path)
        );
      default:
        return false;
    }
  });
}

/** Has the grading service grade what an attempt left behind, and gives the trial its result. */
@Injectable()
export class TrialGrader {
  private readonly logger = new Logger(TrialGrader.name);

  constructor(
    @Inject(Inspection) private readonly inspection: Inspection,
    @Inject(Database) private readonly db: Database,
    @Inject(TrialContainers) private readonly containers: TrialContainers,
    @Inject(TrialStates) private readonly states: TrialStates,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  /**
   * Grades an attempt that `awaitsGrading`, and saves the check results, the ending and the state
   * together. When the grading service gives no grade, in as many retries as the terms allow, the
   * trial ends without one. One that was cancelled meanwhile stays so. It throws only when the
   * database fails, and can then be called again.
   */
  async grade(attempt: Attempt, taskVersion: TaskVersion, terms: TrialTerms): Promise<void> {
    const { trialId } = attempt;
    const context = await this.original(trialId, terms);
    const score = await this.score(attempt, taskVersion, context);
    const { ending, reason } = score;
    const inspect = await this.inspection.prepare(
      trialId,
      ending,
      'grade' in score ? score.grade : null,
      attempt.output,
    );
    await this.states.moveWith(trialId, 'graded', async (transaction) => {
      await transaction.trialScore.create({ data: score });
      await transaction.attempt.update({
        where: { id: attempt.id },
        data: { state: 'graded', ending, reason },
      });
      await inspect(transaction);
    });
  }

  private async original(trialId: string, terms: TrialTerms): Promise<Scoring> {
    const trial = await this.db.trial.findUniqueOrThrow({
      where: { id: trialId },
      select: {
        projectId: true,
        run: { select: { experimentId: true, experiment: { select: { plan: true } } } },
      },
    });
    const original = trial.run
      ? await this.db.scoreVersion.findUnique({
          where: { experimentId_number: { experimentId: trial.run.experimentId, number: 1 } },
        })
      : null;
    const passMark = trial.run
      ? planSchema.parse(trial.run.experiment.plan).analysis.rubricPassMark
      : null;
    return { trialId, terms, projectId: trial.projectId, scoring: original, passMark };
  }

  /** A paused runner gets one bit. A replay of that boundary reuses the exact same marks. */
  async stepDecision(
    attemptId: string,
    trialId: string,
    version: TaskVersion,
    terms: TrialTerms,
    output: TrialOutput,
  ): Promise<boolean> {
    const steps = output.steps ?? [];
    const last = steps.at(-1);
    if (!last || last.position !== steps.length) throw new RerunRequired();
    const attempt = await this.db.attempt.findUniqueOrThrow({
      where: { id: attemptId, trialId },
      select: { stepGrades: true },
    });
    const cache = cachedGrades.parse(attempt.stepGrades ?? {});
    const key = String(last.position);
    if (!cache[key]) {
      const result = await this.assess(
        readContent(version),
        steps,
        last.position,
        await this.original(trialId, terms),
      );
      cache[key] = result;
      await this.db.attempt.updateMany({
        where: { id: attemptId, state: 'running' },
        data: { stepGrades: toJson(cache) },
      });
    }
    return cache[key].grade?.passed ?? false;
  }

  async score(attempt: Attempt, version: TaskVersion, context: Scoring) {
    const { scoring, previous, terms, trialId } = context;
    const judgeIdentity: Pick<Assessed, 'realModel' | 'judgeModelEntryId'> = {
      realModel: null,
      judgeModelEntryId: null,
    };
    const base = {
      trialId,
      taskVersionId: version.id,
      number: scoring?.number ?? 1,
      scoreVersionId: scoring?.id ?? null,
      ...judgeIdentity,
    };
    const content = readContent(version);
    const saved = attempt.output ? (parseTrialOutput(attempt.output).steps ?? []) : [];
    const cache =
      previous === undefined && base.number === 1
        ? cachedGrades.parse(attempt.stepGrades ?? {})
        : {};
    const assessments: AssessmentResult[] = [];
    const executed: StepOutput[] = [];
    let stopped = false;
    for (const [index, step] of content.steps.entries()) {
      const position = index + 1;
      const policy = {
        step: position,
        weight: step.weight,
        required: step.required,
        stop_on_failure: step.stopOnFailure,
      };
      if (stopped) {
        assessments.push({ ...policy, status: 'skipped', grade: null });
        continue;
      }
      const evidence = saved[index];
      if (!evidence || evidence.position !== position || evidence.status === 'interrupted') {
        if (previous !== undefined || base.number !== 1) throw new RerunRequired();
        return {
          ...base,
          ...decideResult(attempt, new PlatformFault('Step evidence was not saved.')),
        };
      }
      executed.push(evidence);
      const result =
        cache[String(position)] ?? (await this.assess(content, executed, position, context));
      if (result.judgeModelEntryId) {
        base.realModel = result.realModel;
        base.judgeModelEntryId = result.judgeModelEntryId;
      }
      if (!result.grade)
        return {
          ...base,
          ...(result.fault
            ? decideResult(attempt, new PlatformFault(result.fault))
            : judgeFault(attempt)),
        };
      assessments.push({ ...policy, status: evidence.status, grade: result.grade });
      stopped =
        evidence.status === 'budget_reached' || (step.stopOnFailure && !result.grade.passed);
    }
    if (content.checks.length || content.criteria.length) {
      const result = await this.assess(content, executed, null, context);
      if (result.judgeModelEntryId) {
        base.realModel = result.realModel;
        base.judgeModelEntryId = result.judgeModelEntryId;
      }
      if (!result.grade)
        return {
          ...base,
          ...(result.fault
            ? decideResult(attempt, new PlatformFault(result.fault))
            : judgeFault(attempt)),
        };
      assessments.push({
        step: null,
        status: 'completed',
        weight: content.taskWeight,
        grade: result.grade,
      });
    }
    const grade = await this.askAgain(
      { assessments, pass_mark: content.overallPassMark },
      terms.platformFaultRetries,
    );
    if (previous !== undefined && grade instanceof PlatformFault) throw grade;
    return {
      ...base,
      ...decideResult(attempt, grade),
      ...(grade instanceof PlatformFault ? {} : { grade: toJson(grade) }),
    };
  }

  private async assess(
    content: VersionContent,
    steps: StepOutput[],
    position: number | null,
    context: Scoring,
  ): Promise<Assessed> {
    const { projectId, scoring, passMark, trialId, terms, previous } = context;
    const assessment = position === null ? content : content.steps[position - 1];
    const last = steps.at(-1);
    if (!assessment || !last) throw new RerunRequired();
    const startingFiles = position === null ? content.startingFiles : last.starting_files;
    // Only the revised execution path needs evidence. A history refresh reuses existing marks.
    if (previous !== undefined || (scoring && scoring.number !== 1)) {
      if (context.filesOmitted && needsFiles(assessment, previous === undefined))
        throw new RerunRequired();
      if (assessment.checks.some((check) => needsOmittedContent(check, last)))
        throw new RerunRequired();
      if (
        previous === undefined &&
        assessment.criteria.length &&
        steps.some((step) =>
          step.changed_files.some((file) => file.content === null && file.omitted !== 'not_text'),
        )
      )
        throw new RerunRequired();
    }
    const result: Assessed = { grade: null, fault: null, judgeModelEntryId: null, realModel: null };
    let rubric: RubricResult | null = null;
    if (assessment.criteria.length) {
      if (previous !== undefined) {
        // Task marks cover exactly the executed prefix in the previous score version.
        if (position === null && steps.length !== (previous?.stopped_at ?? content.steps.length))
          throw new NewMarksRequired();
        rubric =
          previous?.assessments?.find((a) => a.step === position)?.grade?.rubric_result ?? null;
        if (!rubric) throw new NewMarksRequired();
      } else {
        const choice = await judgeChoice(this.db, scoring?.judgeModelEntryId);
        result.judgeModelEntryId = choice?.modelEntryId ?? null;
        result.realModel = choice?.realModel ?? null;
        if (
          !choice?.eligible ||
          (scoring?.realModel &&
            (!choice.realModel || !sameRealModel(scoring.realModel, choice.realModel)))
        )
          return result;
        // Select only prompt and evidence. Never serialize TaskStep, which contains the answer.
        const trajectory = steps.map((s) => {
          const instruction = content.steps[s.position - 1];
          if (!instruction) throw new RerunRequired();
          const changes = stepChanges(s, content.startingFiles);
          return {
            session: instruction.session,
            prompt: s.prompt ?? instruction.prompt,
            reply: s.final_answer ?? '',
            files: changes.changed_files.flatMap(({ path, content }) =>
              content === null ? [] : [{ path, content }],
            ),
            removed_files: changes.removed_files,
          };
        });
        const marking = await mark(
          this.db,
          this.settings,
          choice,
          { projectId, purpose: 'judge', trialId, ...(scoring ? { workId: scoring.id } : {}) },
          {
            ...assessment,
            sessions: trajectory.map(({ prompt }) => ({ prompt })),
            startingFiles,
            passMark: passMark ?? assessment.passMark,
          },
          last.final_answer ?? '',
          trajectory.at(-1)?.files ?? [],
          { trajectory, scope: position === null ? 'task' : 'step' },
        );
        result.realModel = marking.realModel;
        rubric = marking.rubric;
        if (!rubric) return result;
      }
    }
    // Saved deltas use the TaskVersion's starting files, even for a retained workspace.
    // only_changed compares to the actual pre-step snapshot instead.
    const grade = await this.evaluateAssessment(
      { ...assessment, startingFiles: position === null ? startingFiles : workspaceBefore(last) },
      last,
      terms,
      rubric,
      content.startingFiles,
    );
    if (grade instanceof PlatformFault) {
      if (previous !== undefined) throw grade;
      result.fault = grade.message;
    } else result.grade = grade;
    return result;
  }

  async evaluateAssessment(
    {
      startingFiles,
      checks,
      scoring,
    }: Pick<VersionContent, 'checks' | 'scoring'> & { startingFiles: GradeRequest['files'] },
    output: Pick<TrialOutput, 'final_answer' | 'changed_files' | 'removed_files'>,
    terms: TrialTerms,
    rubric: RubricResult | null = null,
    baseFiles = startingFiles,
  ) {
    const left = { final_answer: output.final_answer, files: workspaceAfter(output, baseFiles) };
    const runs = [];
    for (const check of checks)
      if (check.type === 'unit_tests')
        runs.push(await this.containers.tests(check, left.files, limitsUnder(terms)));
    return this.askAgain(
      {
        checks,
        ...left,
        ...(rubric ? { rubric_result: rubric } : {}),
        starting_files: startingFiles,
        scoring,
        test_runs: runs,
      },
      terms.platformFaultRetries,
    );
  }
  /** The grade, or the fault of the last try when none gave one. */
  private async askAgain(
    request: GradeRequest | AggregateRequest,
    retries: number,
  ): Promise<GradeResult | PlatformFault> {
    let wait = FIRST_WAIT_MS;
    for (let retriesLeft = retries; ; retriesLeft -= 1) {
      try {
        return await this.ask(request);
      } catch (error) {
        if (!(error instanceof PlatformFault)) throw error;
        this.logger.warn(error.message);
        if (retriesLeft === 0) return error;
      }
      await setTimeout(wait);
      wait = Math.min(wait * 2, LONGEST_WAIT_MS);
    }
  }

  private async ask(request: GradeRequest | AggregateRequest): Promise<GradeResult> {
    const address = new URL(
      'assessments' in request ? '/aggregate' : '/grade',
      this.settings.gradingUrl,
    ).href;
    const answer = await callInternal('The grading service', address, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // The service takes no half of a character, which an agent can leave in its answer.
      body: JSON.stringify(request, (_, value: unknown) =>
        typeof value === 'string' ? value.toWellFormed() : value,
      ),
    });
    if (!answer.ok) {
      const status = String(answer.status);
      throw new PlatformFault(`The grading service refused a call, with status ${status}.`);
    }
    const grade = await readGrade(answer);
    if (
      'checks' in request
        ? grade.checks.length !== request.checks.length
        : grade.assessments?.length !== request.assessments.length
    ) {
      throw new PlatformFault('The grading service did not answer for every check.');
    }
    return grade;
  }
}

async function readGrade(answer: Response): Promise<GradeResult> {
  try {
    return parseGradeResult(await answer.json());
  } catch (error) {
    throw new PlatformFault(`The grading service gave no valid answer: ${String(error)}`);
  }
}

/**
 * A trial that reached a limit has failed already, whatever its checks say. When a check could not
 * run, or there is no grade, nobody can tell yet why the trial failed (ADR-0011): the reason is the
 * grader's own error, and a person finds the cause.
 */
export function decideResult(
  { ending, reason }: Attempt,
  grade: GradeResult | PlatformFault,
): { ending: TrialResult; reason: string | null } {
  if (grade instanceof PlatformFault) {
    if (ending === null) return { ending: 'failed_awaiting_diagnosis', reason: grade.message };
    return { ending, reason: `${reason ?? ''} It was not graded. ${grade.message}`.trim() };
  }
  if (ending !== null) return { ending, reason };
  const { passed, checks } = grade;
  const notRun = checks.filter(({ outcome }) => outcome === 'could_not_run');
  if (notRun.length > 0) {
    return {
      ending: 'failed_awaiting_diagnosis',
      reason: notRun
        .map(({ name, message }) => `The check "${name}" could not run: ${message}`)
        .join(' '),
    };
  }
  if (passed) return { ending: 'passed', reason: null };
  if (grade.stopped_at)
    return {
      ending: 'failed_wrong_result',
      reason: 'Stopped after step ' + String(grade.stopped_at) + ' failed.',
    };
  if (grade.rubric_result || (grade.assessments?.length ?? 0) > 1)
    return {
      ending: 'failed_wrong_result',
      reason: 'The combined score or a required step, check or criterion did not pass.',
    };
  const count = checks.filter(({ outcome }) => outcome !== 'passed').length;
  return {
    ending: 'failed_wrong_result',
    reason: `${String(count)} of ${String(checks.length)} checks did not pass.`,
  };
}

export function judgeFault({ ending, reason }: Pick<Attempt, 'ending' | 'reason'>) {
  const message = 'The judge gave no usable marks or is no longer calibrated.';
  return ending === 'failed_out_of_budget'
    ? { ending, reason: [reason, message].filter(Boolean).join(' ') }
    : { ending: 'not_scored_judge_fault' as const, reason: message };
}
