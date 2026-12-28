import type { JudgeTurn, StepOutput } from '@goblet/contracts';
import { stepChanges } from '../trials/step-changes.js';
import { leftOutSchema } from '../trials/failures.schema.js';
import type { VersionContent } from '../tasks/task.schema.js';

export function rubrics(content: VersionContent) {
  return [...content.steps, content].filter((rule) => rule.criteria.length);
}

export function filesOmitted(leftOut: unknown) {
  return leftOutSchema.parse(leftOut).some((missing) => missing.what === 'changed_files');
}

/** A check refresh can reuse existing judge marks even if file retention was disabled. */
export function needsFiles(
  { criteria, checks }: Pick<VersionContent, 'criteria' | 'checks'>,
  rejudge: boolean,
) {
  return (rejudge && criteria.length > 0) || checks.some((c) => !c.type.startsWith('final_answer'));
}

/** Use the same evidence for live marking and calibration. Never serialize a TaskStep,
 * which also contains the answer. Callers pass only the executed prefix being assessed.
 */
export function judgeEvidence(
  content: VersionContent,
  steps: StepOutput[],
  position: number | null,
) {
  const trajectory: JudgeTurn[] = [];
  for (const [i, step] of steps.entries()) {
    const instruction = content.steps[i];
    if (!instruction || step.position !== i + 1) return null;
    const changes = stepChanges(step, content.startingFiles);
    trajectory.push({
      session: instruction.session,
      prompt: step.prompt ?? instruction.prompt,
      reply: step.final_answer ?? '',
      files: changes.changed_files.flatMap(({ path, content }) =>
        content === null ? [] : [{ path, content }],
      ),
      removed_files: changes.removed_files,
    });
  }
  const last = trajectory.at(-1);
  if (!last || (position !== null && position !== trajectory.length)) return null;
  return {
    scope: position === null ? ('task' as const) : ('step' as const),
    trajectory,
    reply: last.reply,
    files: last.files,
  };
}
