import { readdir, readFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { crc32 } from 'node:zlib';
import busboy from 'busboy';
import type { Request } from 'express';
import { fromBufferPromise } from 'yauzl';
import { isWorkspacePath } from '@goblet/contracts';
import { refuse, type Problem } from './versions.js';

const bytes = 10 * 1024 * 1024;
const count = 1024;
type File = { path: string; data: Buffer };
function invalid(message: string, file = 'upload'): never {
  refuse([{ file, field: 'path', message }]);
}
export async function upload(req: Request): Promise<File[]> {
  const files: File[] = [];
  try {
    const parser = busboy({
      headers: req.headers,
      preservePath: true,
      defParamCharset: 'utf8',
      limits: { files: count, fields: 0, fileSize: bytes + 1 },
    });
    let total = 0;
    const flags = { exceeded: false };
    parser.on('filesLimit', () => {
      flags.exceeded = true;
    });
    parser.on('fieldsLimit', () => {
      flags.exceeded = true;
    });
    parser.on('file', (field, stream, { filename }) => {
      const parts: Buffer[] = [];
      stream.on('error', () => {
        flags.exceeded = true;
      });
      stream.on('data', (part: Buffer) => {
        total += part.length;
        if (total <= bytes) parts.push(part);
      });
      stream.on('end', () =>
        files.push({
          path: field.includes('/') ? field : (filename ?? ''),
          data: Buffer.concat(parts),
        }),
      );
    });
    await new Promise<void>((resolve, reject) => {
      parser.once('error', reject);
      parser.once('close', resolve);
      req.once('aborted', () => {
        reject(new Error('Aborted'));
      });
      req.pipe(parser);
    });
    if (flags.exceeded || total > bytes || !files.length) throw new Error();
    const [zip] = files;
    if (files.length === 1 && zip?.path.toLowerCase().endsWith('.zip'))
      return await unpack(zip.data);
    return files;
  } catch {
    return invalid('Supply a folder, ZIP or Excel workbook of at most 10 MiB and 1024 files.');
  }
}
export async function unpack(data: Buffer) {
  const zip = await fromBufferPromise(data, { strictFileNames: true, lazyEntries: true });
  const files: File[] = [];
  let total = 0;
  try {
    if (zip.entryCount > count) throw new Error();
    for await (const entry of zip.eachEntry()) {
      const kind = (entry.externalFileAttributes >>> 16) & 0o170000;
      if (kind && kind !== 0o100000 && kind !== 0o040000) throw new Error();
      if (entry.fileName.endsWith('/')) continue;
      total += entry.uncompressedSize;
      if (total > bytes) throw new Error();
      const body = await buffer(await zip.openReadStreamPromise(entry));
      if (crc32(body) !== entry.crc32) throw new Error();
      files.push({ path: entry.fileName, data: body });
    }
    if (!files.length) throw new Error();
    return files;
  } finally {
    zip.close();
  }
}
export async function importFolder(root: string) {
  const files: File[] = [];
  let total = 0;
  async function walk(prefix: string) {
    for (const name of await readdir(join(root, prefix))) {
      if (name === '.gitkeep') continue;
      const path = prefix + name;
      const full = join(root, path);
      const stat = await lstat(full);
      if (stat.isDirectory()) {
        await walk(path + '/');
        continue;
      }
      if (!stat.isFile() || stat.nlink > 1) invalid('Links are not allowed.', path);
      total += stat.size;
      if (files.length >= count || total > bytes) invalid('Folder too large.', path);
      files.push({ path, data: await readFile(full) });
    }
  }
  try {
    await walk('');
  } catch (error) {
    if (error instanceof Error && 'code' in error)
      invalid('Cannot read the configured task import folder.');
    throw error;
  }
  return files;
}
export function folders(files: File[], problems: Problem[]) {
  const groups = new Map<string, Map<string, string>>();
  for (const { path, data } of files) {
    const issue = (message: string) => problems.push({ file: path, field: 'path', message });
    if (!isWorkspacePath(path) || /[\\:\0]/.test(path)) {
      issue('Use a relative path inside the folder.');
      continue;
    }
    const relative = path.replace(/^tasks\//, '');
    const split = relative.indexOf('/');
    if (split <= 0) {
      issue('Include the task key as the folder name.');
      continue;
    }
    const key = relative.slice(0, split);
    const name = relative.slice(split + 1);
    const group = groups.get(key) ?? new Map<string, string>();
    groups.set(key, group);
    if (group.has(name)) {
      issue('Duplicate file.');
      continue;
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
      if (text.includes('\0')) throw new Error();
      group.set(name, text);
    } catch {
      issue('Use UTF-8 text.');
    }
  }
  return groups;
}
