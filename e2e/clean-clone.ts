import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startPlatform } from './start-platform.js';

const repo = resolve(import.meta.dirname, '..');

/**
 * Follows the README on a clean clone: copies .env.example to .env and starts the platform. The clone
 * holds the files git has or would add, so changes not yet committed are tested too.
 */
export default function globalSetup(): () => void {
  const clone = mkdtempSync(join(tmpdir(), 'goblet-clean-clone-'));
  const removeClone = () => {
    rmSync(clone, { recursive: true });
  };
  try {
    const listed = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
    const files = execFileSync('git', listed, { cwd: repo, encoding: 'utf8' }).split('\0');
    for (const file of files) {
      // Git lists another checkout inside this one, such as a ticket's worktree, as a folder. It is
      // no part of a clone.
      if (!file || file.endsWith('/')) continue;
      // Git still lists a file that was deleted and not yet committed.
      if (existsSync(join(repo, file))) cpSync(join(repo, file), join(clone, file));
    }
    copyFileSync(join(clone, '.env.example'), join(clone, '.env'));
    // Only the file may give the settings, not the environment the tests run in.
    const described = readFileSync(join(clone, '.env.example'), 'utf8');
    for (const [, name = ''] of described.matchAll(/^(?:# )?([A-Z_]+)=/gm)) {
      Reflect.deleteProperty(process.env, name);
    }
    process.env['PLATFORM_FOLDER'] = clone;
    process.env['ADMIN_PASSWORD'] = randomBytes(16).toString('hex');
    const removePlatform = startPlatform('clean');
    return () => {
      try {
        removePlatform();
      } finally {
        removeClone();
      }
    };
  } catch (error) {
    removeClone();
    throw error;
  }
}
