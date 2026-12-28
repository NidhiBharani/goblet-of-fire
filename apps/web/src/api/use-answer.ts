import { useQuery } from '@tanstack/vue-query';
import { computed, type ComputedRef, type Ref } from 'vue';
import type { z } from 'zod';
import { callApi, reasonOf, Refusal } from './call-api';

const TRIES = 3;

/**
 * Reads what a page shows from the API, and why it cannot when it fails. `again` says after how many
 * milliseconds to read an answer that is not final again, or false for one that is. Asks nothing while
 * `path` gives none.
 */
export function useAnswer<T extends z.ZodType>(
  path: () => string | undefined,
  answer: T,
  again: (data: z.output<T> | undefined) => number | false = () => false,
): {
  data: Ref<z.output<T> | undefined>;
  /** Read since this page opened. Until then `data` may be what an earlier page was told. */
  fresh: Ref<boolean>;
  failure: ComputedRef<string | undefined>;
  /** The API's answer was no, so asking again is of no use. */
  refused: ComputedRef<boolean>;
  /** Reads again what failed, for a button beside `failure`. Not there after a no. */
  retry: ComputedRef<(() => Promise<unknown>) | undefined>;
  /** Never throws: what goes wrong shows in `failure`. */
  readAgain: () => Promise<unknown>;
} {
  const { data, error, refetch, isFetchedAfterMount } = useQuery({
    queryKey: computed(() => ['answer', path()]),
    queryFn: () => {
      const asked = path();
      if (asked === undefined) throw new Error('Nothing to read');
      return callApi('GET', asked, { answer });
    },
    enabled: () => path() !== undefined,
    refetchInterval: ({ state }) => again(state.data),
    // Asking again does not change a no.
    retry: (tries, reason) => tries < TRIES && !isNo(reason),
  });
  return {
    data,
    fresh: isFetchedAfterMount,
    failure: computed(() => (error.value ? reasonOf(error.value) : undefined)),
    refused: computed(() => isNo(error.value)),
    retry: computed(() => (error.value && !isNo(error.value) ? () => refetch() : undefined)),
    readAgain: () => refetch(),
  };
}

function isNo(error: unknown): boolean {
  return error instanceof Refusal && error.status < 500;
}
