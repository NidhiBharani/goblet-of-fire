import {
  seedMemoryListSchema,
  skillListSchema,
  type SeedMemoryAnswer,
  type SkillAnswer,
} from '@goblet/api/profile';
import { computed } from 'vue';
import { useAnswer } from '../api/use-answer';
import { configVersionName } from '../ui/words';

export type Resource = SkillAnswer | SeedMemoryAnswer;

/** Evidence keeps archived labels, while the editor offers only active versions. */
export function useResources(projectId: string, enabled = true, history = false) {
  const project = '/projects/' + projectId;
  const query = history ? '?history=true' : '';
  const skills = useAnswer(
    () => (enabled ? project + '/skill-versions' + query : undefined),
    skillListSchema,
  );
  const seeds = useAnswer(
    () => (enabled ? project + '/seed-memory-versions' + query : undefined),
    seedMemoryListSchema,
  );
  const ready = computed(() => !!skills.data.value && !!seeds.data.value);
  const failure = computed(() => skills.failure.value ?? seeds.failure.value);
  const retry = computed(() => [skills.retry.value, seeds.retry.value]);
  const byId = computed(
    () =>
      new Map<string, Resource>(
        [...(skills.data.value ?? []), ...(seeds.data.value ?? [])].map((v) => [v.versionId, v]),
      ),
  );
  const resourceName = (id: string) => {
    const version = byId.value.get(id);
    return version
      ? configVersionName(version)
      : ready.value
        ? 'Unavailable version ' + id
        : 'Loading…';
  };
  return { skills: skills.data, seeds: seeds.data, ready, failure, retry, resourceName };
}
