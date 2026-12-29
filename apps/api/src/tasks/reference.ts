import { posix } from 'node:path';
import type { VersionContent } from './task.schema.js';

/** Mirror the runner's numbered inputs when validating the author's reference workspace. */
function introduce(
  files: Map<string, VersionContent['startingFiles'][number]>,
  incoming: VersionContent['startingFiles'],
) {
  if (!incoming.length) return;
  const reserved = new Set(incoming.map((f) => f.path));
  const folders = new Set<string>();
  for (const path of files.keys()) {
    for (let dir = posix.dirname(path); dir !== '.'; dir = posix.dirname(dir)) folders.add(dir);
  }
  for (const file of incoming) {
    const { base, name, ext, dir } = posix.parse(file.path);
    let parent = '';
    for (const part of dir.split('/')) {
      if (!part) continue;
      const folder = posix.join(parent, part);
      if (files.has(folder)) break;
      folders.add(folder);
      parent = folder;
    }
    let path = posix.join(parent, base);
    if (parent !== dir || files.has(path) || folders.has(path)) {
      let number = 1;
      do {
        path = posix.join(parent, name + '.' + String(number++) + ext);
      } while (files.has(path) || folders.has(path) || reserved.has(path));
    }
    files.set(path, { ...file, path });
  }
}

/** An author supplies file changes relative to the workspace presented at this instruction.
 * Carry earlier reference changes only while the workspace lasts. Never supply future replies.
 */
export function* references(task: VersionContent) {
  const initial = () => new Map(task.startingFiles.map((f) => [f.path, f]));
  let files = initial();
  for (const [i, step] of task.steps.entries()) {
    if (step.resetWorkspace) files = initial();
    introduce(files, step.files);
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
