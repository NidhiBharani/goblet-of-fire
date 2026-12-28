import type { VersionContent } from './task.schema.js';

/** An author supplies file changes relative to the workspace presented at this instruction.
 * Carry earlier reference changes only while the workspace lasts. Never supply future replies.
 */
export function* references(task: VersionContent) {
  const initial = () => new Map(task.startingFiles.map((f) => [f.path, f]));
  let files = initial();
  for (const [i, step] of task.steps.entries()) {
    if (step.resetWorkspace) files = initial();
    for (const incoming of step.files)
      if (!files.has(incoming.path)) files.set(incoming.path, incoming);
    const sessions = task.steps.slice(0, i + 1).map(({ prompt, session, answer }, j) => ({
      prompt,
      session,
      ...(j < i ? { reply: answer.finalAnswer } : {}),
    }));
    yield { step: i + 1, content: { ...step, sessions, startingFiles: [...files.values()] } };
    for (const f of step.answer.files) files.set(f.path, f);
    for (const path of step.answer.removedFiles) files.delete(path);
  }
  if (task.checks.length || task.criteria.length)
    yield {
      step: undefined,
      content: {
        ...task,
        sessions: task.steps.map(({ prompt, session, answer }) => ({
          prompt,
          session,
          reply: answer.finalAnswer,
        })),
      },
    };
}

/** An omitted step addresses only the optional assessment of the entire version. */
export function rubricAt(task: VersionContent, step?: number | null) {
  for (const item of references(task)) {
    if (item.step === (step ?? undefined) && item.content.criteria.length) return item.content;
  }
  return undefined;
}
