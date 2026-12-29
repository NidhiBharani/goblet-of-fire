import { parseTraceEvent, parseTrialOutput, type TrialOutput } from '@goblet/contracts';
import { toJson } from '../database/to-json.js';
import type { Plan } from '../experiments/plan.js';
import { Prisma } from '../generated/prisma/client.js';

export function withoutFiles(output: TrialOutput): TrialOutput {
  return {
    ...output,
    steps: (output.steps ?? []).map((step) => ({
      ...step,
      prompt: null,
      starting_files: [],
      omitted_starting_files: [],
      changed_files: [],
      removed_files: [],
    })),
    changed_files: [],
    removed_files: [],
  };
}

/** Apply the locked policy in the same transaction as the result or cancellation. */
export async function retainEvidence(
  tx: Prisma.TransactionClient,
  trial: Prisma.TrialWhereInput,
  { traceDetail, retainedFiles }: Plan['inspection'],
  failed: boolean,
) {
  // Intermediate grades can include quotes and file contents. Only the TrialScore survives.
  await tx.attempt.updateMany({
    where: { trial, stepGrades: { not: Prisma.DbNull } },
    data: { stepGrades: Prisma.DbNull },
  });
  const leftOut = [];
  if (traceDetail === 'without_tool_output') {
    const trace = await tx.traceEvent.findMany({ where: { attempt: { trial } } });
    for (const { attemptId, position, event: stored } of trace) {
      const event = parseTraceEvent(stored);
      if (event.type === 'tool_result')
        await tx.traceEvent.update({
          where: { attemptId_position: { attemptId, position } },
          data: { event: toJson({ ...event, output: '' }) },
        });
    }
    leftOut.push({ what: 'tool_output', setting: 'traceDetail', value: traceDetail });
  }
  if (retainedFiles === 'none' || (retainedFiles === 'failed_trials' && !failed)) {
    const attempts = await tx.attempt.findMany({
      where: { trial },
      select: { id: true, output: true },
    });
    for (const { id, output } of attempts) {
      if (output)
        await tx.attempt.update({
          where: { id },
          data: { output: toJson(withoutFiles(parseTrialOutput(output))) },
        });
    }
    leftOut.push({ what: 'changed_files', setting: 'retainedFiles', value: retainedFiles });
  }
  if (leftOut.length) await tx.trial.updateMany({ where: trial, data: { leftOut } });
}
