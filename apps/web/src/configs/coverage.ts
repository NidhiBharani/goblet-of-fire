import type { z } from 'zod';
import { coverageSchema, type ConfigSettings } from '@goblet/api/config';
import { useAnswer } from '../api/use-answer';
import { harnessName, inWords } from '../ui/words';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';

export function useCoverage(projectId: string) {
  const { choice } = useAwaitingDiagnosis();
  return useAnswer(
    () => `/projects/${projectId}/config-coverage?awaiting-diagnosis=${choice.value}`,
    coverageSchema,
  );
}
export type ProfileName = z.infer<typeof coverageSchema>['profiles'][number];
/** A profile that is not among them, as while they are read, has no name to show. */
export function profileName(id: string, profiles: ProfileName[]) {
  const p = profiles.find((p) => p.id === id);
  return p ? p.name + ' v' + String(p.number) : 'Named profile';
}

export function profileProblem(
  profiles: Pick<ProfileName, 'id' | 'incompatibleBuilds'>[],
  choice: ConfigSettings['profiles'],
  buildId: string,
) {
  if (choice.mode === 'none') return;
  if (choice.mode === 'each_agents_own')
    return 'This version has older profile mappings. Choose one profile version or No profile.';
  const profile = profiles.find((p) => p.id === choice.profileVersionId);
  if (!profile) return 'This profile is unavailable. Choose another profile or No profile.';
  return profile.incompatibleBuilds[buildId];
}

export const memoryNames: Record<ConfigSettings['memoryMode'], string> = {
  on: 'On',
  on_from_seed: 'On, from seed',
  shared: 'Shared',
  off: 'Off',
};
export const skillNames: Record<ConfigSettings['skills'], string> = {
  own_and_profile: 'Own and profile',
  profile_only: 'Profile only',
  off: 'Off',
};
const valueNames: Record<string, string> = { ...memoryNames, ...skillNames };

/** The value of a part of a config as a person reads it. */
export function shown(
  part: string,
  value: ConfigSettings[keyof ConfigSettings] | string[],
  profiles: ProfileName[],
): string {
  if (part === 'seedMemoryVersionId' && value === null) return 'None';
  if (value === null) return part === 'tools' ? 'Harness defaults without web' : 'Model default';
  if (Array.isArray(value)) return inWords(value.join(', ')) || 'None';
  if (typeof value === 'object') {
    if (value.mode === 'none') return 'No profile';
    if (value.mode === 'named') return profileName(value.profileVersionId, profiles);
    const known = value.versions
      .filter((v) => profiles.some((p) => p.id === v.profileVersionId))
      .map((v) => profileName(v.profileVersionId, profiles));
    return 'Historical mappings' + (known.length ? ': ' + known.join(', ') : '');
  }
  if (typeof value === 'number') return value.toLocaleString('en', { maximumFractionDigits: 10 });
  if (part === 'thinkingEffort' && value === 'xhigh') return 'Extra high';
  if (part === 'harness') return harnessName(value);
  if (part === 'instructions') return value || 'None';
  if (part === 'memoryMode' || part === 'skills') return valueNames[value] ?? inWords(value);
  return part === 'model' || part === 'harnessVersion' ? value : inWords(value);
}
