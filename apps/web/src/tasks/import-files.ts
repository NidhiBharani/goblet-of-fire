/** A file of a task folder and its place in it. A ZIP or workbook has the place `file`. */
export type ImportFile = [path: string, file: File];

/** What a file chooser gave: the files of a folder, or one ZIP or workbook. */
export function chosenFiles(files: File[]): ImportFile[] {
  return files.map((file) => [file.webkitRelativePath || 'file', file]);
}

/** What was dropped: folders with all they hold, or a ZIP or workbook. */
export async function droppedFiles({ items }: DataTransfer): Promise<ImportFile[]> {
  // The entries are gone once the drop event is over, so they are taken before anything waits.
  const entries = Array.from(items).flatMap((item) => item.webkitGetAsEntry() ?? []);
  return (await Promise.all(entries.map((entry) => filesOf(entry)))).flat();
}

async function filesOf(entry: FileSystemEntry, inFolder = false): Promise<ImportFile[]> {
  if (entry instanceof FileSystemFileEntry) {
    const file = await new Promise<File>((found, failed) => {
      entry.file(found, failed);
    });
    return [[inFolder ? entry.fullPath.slice(1) : 'file', file]];
  }
  if (!(entry instanceof FileSystemDirectoryEntry)) return [];
  const reader = entry.createReader();
  const found: ImportFile[] = [];
  // A reader gives a large folder in parts, and nothing when it is done.
  for (;;) {
    const part = await new Promise<FileSystemEntry[]>((read, failed) => {
      reader.readEntries(read, failed);
    });
    if (!part.length) return found;
    found.push(...(await Promise.all(part.map((child) => filesOf(child, true)))).flat());
  }
}

/** The folder, ZIP or workbook, as a person knows it. */
export function nameOf([first]: ImportFile[]): string {
  if (!first) return 'The import';
  const [path, file] = first;
  return path === 'file' ? file.name : (path.split('/')[0] ?? path);
}
