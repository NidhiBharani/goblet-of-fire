import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  parseGradeResult,
  parseTrialOutput,
  type GradeRequest,
  type GradeResult,
  type StartingFile,
} from '@goblet/contracts';
import { Database } from '../database/database.js';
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
    @Inject(TrialContainers) private readonly containers: TrialContainers,
    @Inject(Database) private readonly database: Database,
    @Inject(TrialStates) private readonly states: TrialStates,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  /**
   * Grades an attempt that `awaitsGrading`, and saves the check results, the ending and the state
   * together. When the grading service gives no grade, in as many retries as the terms allow, the
   * trial ends without one. It throws only when the database fails, and can then be called again.
   */
  async grade(attempt: Attempt, taskVersion: TaskVersion, terms: TrialTerms): Promise<void> {
    const grade = await this.evaluate(taskVersion, attempt.output, terms);
    const { ending, reason } = decideResult(attempt, grade);
    const { trialId } = attempt;
    await this.database.$transaction([
      this.database.trialScore.create({
        data: {
          trialId,
          number: 1,
          taskVersionId: taskVersion.id,
          ending,
          reason,
          ...(grade instanceof PlatformFault ? {} : { grade: toJson(grade) }),
        },
      }),
      this.database.attempt.update({
        where: { id: attempt.id },
        data: { state: 'graded', ending, reason },
      }),
      this.database.trial.update({ where: { id: trialId }, data: { state: 'graded' } }),
    ]);
    await this.states.publish(trialId, 'graded');
  }

  async evaluate(version: TaskVersion, output: unknown, terms: TrialTerms) {
    const { startingFiles, checks, scoring } = readContent(version);
    const left = leftBehind(output, startingFiles);
    const runs = [];
    for (const check of checks)
      if (check.type === 'unit_tests')
        runs.push(await this.containers.tests(check, left.files, limitsUnder(terms)));
    return this.askAgain(
      { checks, ...left, starting_files: startingFiles, scoring, test_runs: runs },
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
function decideResult(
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
  const count = checks.filter(({ outcome }) => outcome !== 'passed').length;
  return {
    ending: 'failed_wrong_result',
    reason: `${String(count)} of ${String(checks.length)} checks did not pass.`,
  };
}
