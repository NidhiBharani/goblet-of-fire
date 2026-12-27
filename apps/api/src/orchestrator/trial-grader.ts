import { Inspection } from './inspection.js';
import { Database } from '../database/database.js';
import { planSchema } from '../experiments/plan.js';
import { judgeChoice } from '../judge/judge-choice.js';
import { mark } from '../judge/mark.js';
import { sameRealModel } from '../models/versions.js';
import type { ScoreVersion } from '../generated/prisma/client.js';
import type { RubricResult } from '@goblet/contracts';
import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  parseGradeResult,
  parseTrialOutput,
  type GradeRequest,
  type GradeResult,
  type StartingFile,
} from '@goblet/contracts';
import { toJson } from '../database/to-json.js';
import type { Attempt, TaskVersion, TrialResult } from '../generated/prisma/client.js';
import { SETTINGS, type Settings } from '../settings.js';
import { readContent } from '../tasks/versions.js';
import { TrialContainers } from './trial-containers.js';
import { limitsUnder } from './attempt-limits.js';
import { TrialStates } from '../trials/trial-states.js';
import type { TrialTerms } from '../trials/trial.schema.js';
import { callInternal, PlatformFault } from './internal-call.js';

/** The wait before the grading is first tried again. Each later one is twice as long, to a limit. */
const FIRST_WAIT_MS = 5_000;
const LONGEST_WAIT_MS = 60_000;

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
    const score = await this.score(
      attempt,
      taskVersion,
      terms,
      trial.projectId,
      original,
      passMark,
    );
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

  async score(
    attempt: Attempt,
    version: TaskVersion,
    terms: TrialTerms,
    projectId: string,
    scoring: ScoreVersion | null,
    passMark: number | null,
  ) {
    const { trialId, output } = attempt;
    const base = {
      trialId,
      taskVersionId: version.id,
      number: scoring?.number ?? 1,
      scoreVersionId: scoring?.id ?? null,
    };
    const content = readContent(version);
    let rubric: RubricResult | null = null;
    let judgeModelEntryId: string | null = null,
      realModel: string | null = null;
    if (content.criteria.length) {
      const choice = await judgeChoice(this.db, scoring?.judgeModelEntryId);
      judgeModelEntryId = choice?.modelEntryId ?? null;
      realModel = choice?.realModel ?? null;
      if (
        choice?.eligible &&
        (!scoring?.realModel || (realModel && sameRealModel(scoring.realModel, realModel)))
      ) {
        const left = output === null ? null : parseTrialOutput(output);
        const result = await mark(
          this.db,
          this.settings,
          choice,
          { projectId, purpose: 'judge', trialId, ...(scoring ? { workId: scoring.id } : {}) },
          { ...content, passMark: passMark ?? content.passMark },
          left?.final_answer ?? '',
          left?.changed_files.flatMap((f) =>
            f.content === null ? [] : [{ path: f.path, content: f.content }],
          ),
        );
        realModel = result.realModel;
        rubric = result.rubric;
      }
      if (!rubric)
        return {
          ...base,
          realModel,
          judgeModelEntryId,
          ...judgeFault(attempt),
        };
    }
    const grade = await this.evaluate(version, output, terms, rubric);
    return {
      ...base,
      judgeModelEntryId,
      realModel,
      ...decideResult(attempt, grade),
      ...(grade instanceof PlatformFault ? {} : { grade: toJson(grade) }),
    };
  }

  async evaluate(
    version: TaskVersion,
    output: unknown,
    terms: TrialTerms,
    rubric: RubricResult | null = null,
  ) {
    const { startingFiles, checks, scoring } = readContent(version);
    const left = leftBehind(output, startingFiles);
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
    request: GradeRequest,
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

  private async ask(request: GradeRequest): Promise<GradeResult> {
    const address = new URL('/grade', this.settings.gradingUrl).href;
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
    if (grade.checks.length !== request.checks.length) {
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

/** The final answer and the workspace as the agent left it. Nothing when none of it could be read. */
function leftBehind(
  stored: unknown,
  startingFiles: StartingFile[],
): Pick<GradeRequest, 'final_answer' | 'files'> {
  if (stored === null) return { final_answer: null, files: [] };
  const { final_answer, changed_files, removed_files } = parseTrialOutput(stored);
  const gone = new Set([...removed_files, ...changed_files.map(({ path }) => path)]);
  const unchanged = startingFiles.filter(({ path }) => !gone.has(path));
  return { final_answer, files: [...unchanged, ...changed_files] };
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
  if (grade.rubric_result)
    return {
      ending: 'failed_wrong_result',
      reason: 'The combined score or a required check or criterion did not pass.',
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
