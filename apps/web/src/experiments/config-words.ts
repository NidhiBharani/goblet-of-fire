import type { ConfigVersionAnswer } from '@goblet/api/config';
import { memoryNames, shown, type ProfileName } from '../configs/coverage';
import { harnessBuild } from '../ui/words';

/** What a config is made of, in one line. */
export function compositionOf(
  version: ConfigVersionAnswer | undefined,
  profiles: ProfileName[],
): string {
  if (!version) return '';
  const memory = memoryNames[version.settings.memoryMode].toLowerCase();
  const profile = shown('profiles', version.settings.profiles, profiles);
  return `${harnessBuild(version.harness)}, ${version.model}, memory\u00a0${memory}, ${profile}`;
}
