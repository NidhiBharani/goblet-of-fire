import { coverageSchema, type ConfigSettings } from '@goblet/api/config';

import { useAnswer } from '../api/use-answer';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';

export function useCoverage(projectId: string) {
  const { choice } = useAwaitingDiagnosis();
  return useAnswer(
    () => `/projects/${projectId}/config-coverage?awaiting-diagnosis=${choice.value}`,
    coverageSchema,
  );
}
export type ProfileName = { id: string; name: string; number: number; seeded: boolean };
export function profileName(id: string, profiles: ProfileName[]) {
  const p = profiles.find((p) => p.id === id);
  return p ? p.name + ' v' + String(p.number) : id;
}
export function shown(
  part: string,
  value: ConfigSettings[keyof ConfigSettings],
  profiles: ProfileName[],
): string {
  if (value === null) return part === 'tools' ? 'Harness defaults without web' : 'Model default';
  if (Array.isArray(value)) return value.join(', ').replaceAll('_', ' ') || 'None';
  if (typeof value === 'object')
    return value.mode === 'named'
      ? profileName(value.profileVersionId, profiles)
      : 'Each agent’s own' +
          (value.versions.length
            ? ' · ' +
              value.versions.map((v) => profileName(v.profileVersionId, profiles)).join(', ')
            : '');
  if (typeof value === 'number') return value.toLocaleString('en', { maximumFractionDigits: 10 });
  return part === 'model' || part === 'harness' || part === 'harnessVersion'
    ? value
    : value.replaceAll('_', ' ');
}
