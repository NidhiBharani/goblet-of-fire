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
import { readTaskParts } from '../tasks/task-content.js';
import { TrialStates } from '../trials/trial-states.js';
import { callInternal, PlatformFault } from './internal-call.js';
import { ORCHESTRATOR_SETTINGS, type OrchestratorSettings } from './orchestrator-settings.js';

/** The wait before the grading is first tried again. Each later one is twice as long, to a limit. */
const FIRST_WAIT_MS = 5_000;
const LONGEST_WAIT_MS = 60_000;

/** Has the grading service grade what an attempt left behind, and gives the trial its result. */
@Injectable()
export class TrialGrader {
  private readonly logger = new Logger(TrialGrader.name);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(TrialStates) private readonly states: TrialStates,
    @Inject(SETTINGS) private readonly settings: Settings,
    @Inject(ORCHESTRATOR_SETTINGS) private readonly orchestrator: OrchestratorSettings,
  ) {}

  /**
   * Grades an attempt that `awaitsGrading`, and saves the check results, the ending and the state
   * together. When the grading service gives no grade, however often it is asked, the trial ends
   * without one. It throws only when the database fails, and can then be called again.
   */
  async grade(attempt: Attempt, taskVersion: TaskVersion): Promise<void> {
    const { startingFiles, checks } = readTaskParts(taskVersion);
    const grade = await this.askAgain({ checks, ...leftBehind(attempt.output, startingFiles) });
    const { ending, reason } = decideResult(attempt, grade);
    const { trialId } = attempt;
    await this.database.$transaction([
      this.database.checkResult.createMany({
        data: checksOf(grade).map((result, index) => ({
          trialId,
          position: index + 1,
          result: toJson(result),
        })),
      }),
      this.database.attempt.update({
        where: { id: attempt.id },
        data: { state: 'graded', ending, reason },
      }),
      this.database.trial.update({ where: { id: trialId }, data: { state: 'graded' } }),
    ]);
    await this.states.publish(trialId, 'graded');
  }

  /** The grade, or the fault of the last try when none gave one. */
  private async askAgain(request: GradeRequest): Promise<GradeResult | PlatformFault> {
    let wait = FIRST_WAIT_MS;
    for (let retriesLeft = this.orchestrator.platformFaultRetries; ; retriesLeft -= 1) {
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

function checksOf(grade: GradeResult | PlatformFault): GradeResult['checks'] {
  return grade instanceof PlatformFault ? [] : grade.checks;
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
