import type { ChangedFiles } from './trial.schema.js';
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

/** One before/after view for the whole trial or one instruction. */
export function describeChanges(
  startingFiles: StartingFile[],
  changedFiles: OutputFile[],
  removedFiles: string[],
): ChangedFiles {
  const files: ChangedFiles['files'] = [];
  const start = new Map(startingFiles.map((f) => [f.path, f.content]));
  for (const { path, content, size, omitted } of changedFiles) {
    const before = start.get(path) ?? null;
    files.push({
      path,
      change: before === null ? 'created' : 'changed',
      before,
      after: content,
      sizeBefore: before === null ? null : Buffer.byteLength(before),
      sizeAfter: content === null ? (size ?? null) : Buffer.byteLength(content),
      omitted: content === null ? (omitted ?? 'not_text') : null,
    });
  }
  for (const path of removedFiles) {
    const before = start.get(path) ?? null;
    files.push({
      path,
      change: 'deleted',
      before,
      after: null,
      sizeBefore: before === null ? null : Buffer.byteLength(before),
      sizeAfter: null,
      omitted: null,
    });
  }
  return { leftOutBy: null, files };
}
