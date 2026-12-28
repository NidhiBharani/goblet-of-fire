import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import type { StartingFile, TrialOutput } from '@goblet/contracts';
import { extract, type Extract as Archive } from 'tar-stream';
import { z } from 'zod';

type Entry = Archive extends AsyncIterable<infer E> ? E : never;

export type Changes = Pick<TrialOutput, 'changed_files' | 'removed_files'>;

/**
 * In bytes, and the same as the runner's (python/runner/src/runner/workspace.py): the largest file
 * whose content is carried, and the most content over all files. Others carry only metadata.
 */
const LARGEST_FILE = 5_000_000;
const LARGEST_CONTENT = 20_000_000;
/** In characters, over the names of all files and links. An agent can leave millions of them. */
const LARGEST_NAMES = 50_000_000;
/** As many links as Linux follows to one file. */
const MOST_LINKS = 40;

/** A file's content, or its size when it is too large to carry. */
type Files = Map<string, Buffer | { size: number; sha256?: string }>;

/**
 * Compares Docker's archive of a workspace with the starting files, as the runner does when it
 * lives to. The agent chose every name and link in it, so nothing is written to disk.
 */
export async function findChanges(
  archive: ReadableStream<Uint8Array>,
  workspace: string,
  startingFiles: StartingFile[],
): Promise<Changes> {
  const starting = new Map(
    startingFiles.map(({ path, content }) => [path, Buffer.from(content)] as const),
  );
  const files = await readFiles(archive, workspace, starting);
  const changed_files: Changes['changed_files'] = [];
  let room = LARGEST_CONTENT;
  for (const path of [...files.keys()].sort()) {
    const file = files.get(path);
    if (file === undefined) continue;
    const content = Buffer.isBuffer(file) ? file : null;
    if (content && starting.get(path)?.equals(content)) continue;
    const carried = content && content.length <= room ? content : null;
    room -= carried?.length ?? 0;
    const text = carried && asText(carried);
    changed_files.push(
      text === null
        ? {
            path,
            content: null,
            size: Buffer.isBuffer(file) ? file.length : file.size,
            sha256: Buffer.isBuffer(file)
              ? createHash('sha256').update(file).digest('hex')
              : (file.sha256 ?? null),
            omitted: carried ? 'not_text' : 'too_large',
          }
        : { path, content: text },
    );
  }
  const removed_files = [...starting.keys()].filter((path) => !files.has(path));
  return { changed_files, removed_files };
}

/** Every regular file, links to one inside the workspace included. */
async function readFiles(
  archive: ReadableStream<Uint8Array>,
  workspace: string,
  starting: ReadonlyMap<string, Buffer>,
): Promise<Files> {
  const files: Files = new Map();
  const links = new Map<string, string>();
  let held = 0;
  let names = 0;
  const readEntry = async (entry: Entry) => {
    const { name, type, linkname, size } = entry.header;
    const path = insideWorkspace(name);
    names += name.length + (linkname ? linkname.length : 0);
    if (names > LARGEST_NAMES) throw new Error('It holds too many files.');
    if (type === 'symlink' && linkname) {
      // From the root, as the container sees it.
      links.set(path, posix.resolve(workspace, posix.dirname(path), linkname));
    } else if (type === 'link' && linkname) {
      // A second name of a file that came before.
      files.set(path, files.get(insideWorkspace(linkname)) ?? { size });
    } else if (type === 'file') {
      const isStarting = starting.get(path)?.length === size;
      const isKept = size <= LARGEST_FILE && (isStarting || held + size <= LARGEST_CONTENT);
      files.set(path, isKept ? await readContent(entry) : { size, sha256: await digest(entry) });
      if (isKept && !isStarting) held += size;
    }
    entry.resume();
  };

  const tar = extract();
  const source = Readable.from(archive);
  source.on('error', (error) => {
    tar.destroy(error);
  });
  source.pipe(tar);
  try {
    for await (const entry of tar) await readEntry(entry);
  } finally {
    source.destroy();
  }

  for (const path of links.keys()) {
    let target: string | undefined = path;
    for (let followed = 0; target && links.has(target) && followed < MOST_LINKS; followed += 1) {
      const next: string = links.get(target) ?? '';
      target = next.startsWith(`${workspace}/`) ? next.slice(workspace.length + 1) : undefined;
    }
    const content = target === undefined ? undefined : files.get(target);
    if (content !== undefined) files.set(path, content);
  }
  return files;
}

/** Docker puts the name of the folder it was asked for before every path. */
function insideWorkspace(name: string): string {
  return name.slice(name.indexOf('/') + 1);
}

async function digest(entry: Entry): Promise<string> {
  const hash = createHash('sha256');
  for await (const part of entry) hash.update(z.instanceof(Uint8Array).parse(part));
  return hash.digest('hex');
}

async function readContent(entry: Entry): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const part of entry) parts.push(z.instanceof(Uint8Array).parse(part));
  return Buffer.concat(parts);
}

function asText(content: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content);
  } catch {
    return null;
  }
}
