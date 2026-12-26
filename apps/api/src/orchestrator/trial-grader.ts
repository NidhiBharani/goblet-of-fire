import { Inject, Injectable } from '@nestjs/common';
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

/** Has the grading service grade what an attempt left behind, and gives the trial its result. */
@Injectable()
export class TrialGrader {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(TrialStates) private readonly states: TrialStates,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  /**
   * Grades an attempt that `awaitsGrading`, and saves the check results, the ending and the state
   * together. When there is no grade to be had it throws a `PlatformFault` and changes nothing, so
   * it can be called again.
   */
  async grade(attempt: Attempt, taskVersion: TaskVersion): Promise<void> {
    const { startingFiles, checks } = readTaskParts(taskVersion);
    const grade = await this.ask({ checks, ...leftBehind(attempt.output, startingFiles) });
    const { ending, reason } = decideResult(attempt, grade);
    const { trialId } = attempt;
    await this.database.$transaction([
      this.database.checkResult.createMany({
        data: grade.checks.map((result, index) => ({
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
    const grade = parseGradeResult(await answer.json());
    if (grade.checks.length !== request.checks.length) {
      throw new PlatformFault('The grading service did not answer for every check.');
    }
    return grade;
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

/** A trial that reached a limit has failed already, whatever its checks say. */
function decideResult(
  { ending, reason }: Attempt,
  { passed, checks }: GradeResult,
): { ending: TrialResult; reason: string | null } {
  if (ending !== null) return { ending, reason };
  if (passed) return { ending: 'passed', reason: null };
  const count = checks.filter(({ outcome }) => outcome !== 'passed').length;
  return {
    ending: 'failed_wrong_result',
    reason: `${String(count)} of ${String(checks.length)} checks did not pass.`,
  };
}
