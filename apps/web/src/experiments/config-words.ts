import type { ConfigVersionAnswer } from '@goblet/api/config';
import { memoryNames } from '../configs/coverage';
import { harnessBuild } from '../ui/words';

export function versionName({ name, number }: ConfigVersionAnswer): string {
  return `${name}, version ${String(number)}`;
}

/** What a config is made of, in one line. */
export function compositionOf(version: ConfigVersionAnswer | undefined): string {
  if (!version) return '';
  const memory = memoryNames[version.settings.memoryMode].toLowerCase();
  return `${harnessBuild(version.harness)}, ${version.model}, memory ${memory}`;
}
