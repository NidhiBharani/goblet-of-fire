import { useQuery } from '@tanstack/vue-query';
import { computed, type ComputedRef, type Ref } from 'vue';
import type { z } from 'zod';
import { callApi, reasonOf, Refusal } from './call-api';

const TRIES = 3;

/** Reads what a page shows from the API, and why it cannot when it fails. */
export function useAnswer<T extends z.ZodType>(
  path: () => string,
  answer: T,
): { data: Ref<z.output<T> | undefined>; failure: ComputedRef<string | undefined> } {
  const { data, error } = useQuery({
    queryKey: computed(() => ['answer', path()]),
    queryFn: () => callApi('GET', path(), { answer }),
    // Asking again does not change a no.
    retry: (tries, reason) => tries < TRIES && !(reason instanceof Refusal && reason.status < 500),
  });
  return { data, failure: computed(() => (error.value ? reasonOf(error.value) : undefined)) };
}
