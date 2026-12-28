import { changesSchema, taskSetVersionSchema } from '@goblet/api/task';
import { computed } from 'vue';
import { useAnswer } from '../api/use-answer';

/** A task set: the version in use, and what its next version would change. */
export function useTaskSet(path: () => string) {
  const versions = useAnswer(() => path() + '/versions', taskSetVersionSchema.array());
  const changes = useAnswer(() => path() + '/changes', changesSchema);
  return {
    /** The version in use. 0 before the first one is published. */
    number: computed(() => versions.data.value?.[0]?.number ?? 0),
    ready: computed(() => !!versions.data.value && !!changes.data.value),
    diff: changes.data,
    count: computed(() => {
      const diff = changes.data.value;
      return diff
        ? diff.added.length + diff.removed.length + diff.changed.length + Number(diff.reordered)
        : 0;
    }),
    failure: computed(() => versions.failure.value ?? changes.failure.value),
    readAgain: () => Promise.all([versions.readAgain(), changes.readAgain()]),
  };
}
