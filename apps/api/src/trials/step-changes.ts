import { createHash } from 'node:crypto';
import type { ChangedFiles } from './trial.schema.js';
import type { OutputFile, StartingFile, StepOutput, TrialOutput } from '@goblet/contracts';

type Changes = Pick<TrialOutput, 'changed_files' | 'removed_files'>;

/** The runner always records files relative to the initial task, even after a reset. */
export function workspaceAfter(
  { changed_files, removed_files }: Changes,
  startingFiles: OutputFile[],
): OutputFile[] {
  const replaced = new Set([...removed_files, ...changed_files.map(({ path }) => path)]);
  return [...startingFiles.filter(({ path }) => !replaced.has(path)), ...changed_files];
}

export function workspaceBefore(step: StepOutput): OutputFile[] {
  return [...step.starting_files, ...(step.omitted_starting_files ?? [])];
}

/** Compare bytes even when only one snapshot had room for a file's text. */
function sameFile(before: OutputFile | undefined, after: OutputFile): boolean {
  if (!before) return false;
  if (before.content !== null && after.content !== null) return before.content === after.content;
  const digest = (file: OutputFile) =>
    file.content === null ? file.sha256 : createHash('sha256').update(file.content).digest('hex');
  const original = digest(before);
  return original != null && original === digest(after);
}

/** Compare the reconstructed workspace with what this instruction actually received. */
export function stepChanges(step: StepOutput, startingFiles: StartingFile[]): Changes {
  const before = new Map(workspaceBefore(step).map((file) => [file.path, file]));
  const after = workspaceAfter(step, startingFiles);
  const changed_files = after.filter((file) => !sameFile(before.get(file.path), file));
  for (const file of after) before.delete(file.path);
  return { changed_files, removed_files: [...before.keys()] };
}

/** One before/after view for the whole trial or one instruction. */
export function describeChanges(
  startingFiles: OutputFile[],
  changedFiles: OutputFile[],
  removedFiles: string[],
): ChangedFiles {
  const files: ChangedFiles['files'] = [];
  const start = new Map(startingFiles.map((f) => [f.path, f]));
  const sizeOf = (file: OutputFile | undefined) =>
    file?.content == null ? (file?.size ?? null) : Buffer.byteLength(file.content);
  for (const { path, content, size, omitted } of changedFiles) {
    const before = start.get(path);
    files.push({
      path,
      change: before ? 'changed' : 'created',
      before: before?.content ?? null,
      after: content,
      sizeBefore: sizeOf(before),
      sizeAfter: content === null ? (size ?? null) : Buffer.byteLength(content),
      omitted: content === null ? (omitted ?? 'not_text') : null,
    });
  }
  for (const path of removedFiles) {
    const before = start.get(path);
    files.push({
      path,
      change: 'deleted',
      before: before?.content ?? null,
      after: null,
      sizeBefore: sizeOf(before),
      sizeAfter: null,
      omitted: null,
    });
  }
  return { leftOutBy: null, files };
}
