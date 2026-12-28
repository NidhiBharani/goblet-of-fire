import type { OutputFile, StartingFile, StepOutput, TrialOutput } from '@goblet/contracts';

type Changes = Pick<TrialOutput, 'changed_files' | 'removed_files'>;

/** The runner always records files relative to the initial task, even after a reset. */
export function workspaceAfter(
  { changed_files, removed_files }: Changes,
  startingFiles: StartingFile[],
): OutputFile[] {
  const replaced = new Set([...removed_files, ...changed_files.map(({ path }) => path)]);
  return [...startingFiles.filter(({ path }) => !replaced.has(path)), ...changed_files];
}

/** Compare the reconstructed workspace with what this instruction actually received. */
export function stepChanges(step: StepOutput, startingFiles: StartingFile[]): Changes {
  const before = new Map(step.starting_files.map((file) => [file.path, file.content]));
  const after = workspaceAfter(step, startingFiles);
  const changed_files = after.filter(({ path, content }) => before.get(path) !== content);
  for (const file of after) before.delete(file.path);
  return { changed_files, removed_files: [...before.keys()] };
}
