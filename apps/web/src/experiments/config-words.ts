import type { ConfigVersionAnswer } from '@goblet/api/config';
import { memoryModes } from '../configs/library';
import { harnessBuild } from '../ui/words';

/** What a config is made of, in one line. */
export function compositionOf(version: ConfigVersionAnswer | undefined): string {
  if (!version) return '';
  const memory = memoryModes[version.settings.memoryMode].toLowerCase();
  return `${harnessBuild(version.harness)}, ${version.model}, memory\u00a0${memory}`;
}
