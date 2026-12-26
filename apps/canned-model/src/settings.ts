/** Reads the folders to load scripts from, or names the missing setting and ends the process. */
export function readScriptFoldersOrExit(env: NodeJS.ProcessEnv): string[] {
  const folders = (env['CANNED_MODEL_SCRIPTS'] ?? '')
    .split(',')
    .map((folder) => folder.trim())
    .filter((folder) => folder !== '');
  if (folders.length > 0) return folders;

  console.error('Cannot start. CANNED_MODEL_SCRIPTS is missing: the folders that hold scripts,');
  console.error('separated by commas. apps/canned-model/README.md describes it.');
  process.exit(1);
}
