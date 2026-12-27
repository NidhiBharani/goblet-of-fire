import { sampleSizeSchema, type PlannedSize, type SampleSize } from '@goblet/api/sample-size';
import { useQuery } from '@tanstack/vue-query';
import { computed, onScopeDispose, ref, watch, type ComputedRef } from 'vue';
import { callApi, reasonOf } from '../api/call-api';

/** The simulated runs take some seconds, and more on a busy machine. */
const ANSWER_LIMIT_MS = 60_000;
/** Each question is seconds of work, so none is asked between two keystrokes. */
const TYPING_PAUSE_MS = 400;

/** Asks how many main tasks a size takes, and again when it changes. No size asks nothing. */
export function useSampleSize(
  projectId: () => string,
  size: () => PlannedSize | undefined,
): {
  answer: ComputedRef<SampleSize | undefined>;
  failure: ComputedRef<string | undefined>;
  askAgain: () => void;
} {
  const wanted = computed(() => {
    const numbers = size();
    if (!numbers) return undefined;
    const search = new URLSearchParams(
      Object.entries(numbers).map(([name, value]) => [name, String(value)]),
    );
    return `/projects/${projectId()}/sample-size?${search.toString()}`;
  });
  const asked = ref(wanted.value);
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(wanted, (path) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      asked.value = path;
    }, TYPING_PAUSE_MS);
  });
  onScopeDispose(() => {
    clearTimeout(timer);
  });

  const { data, error, isFetching, refetch } = useQuery({
    queryKey: computed(() => ['sample-size', asked.value]),
    queryFn: () =>
      callApi('GET', asked.value ?? '', { answer: sampleSizeSchema, limitMs: ANSWER_LIMIT_MS }),
    enabled: () => asked.value !== undefined,
    // The same question always has the same answer.
    staleTime: Infinity,
    // The person can ask again, and need not wait to learn that there is no answer.
    retry: false,
  });
  /** What was asked before never stands beside the numbers of now. */
  const isCurrent = computed(() => wanted.value !== undefined && wanted.value === asked.value);
  return {
    answer: computed(() => (isCurrent.value ? data.value : undefined)),
    failure: computed(() =>
      isCurrent.value && error.value && !isFetching.value ? reasonOf(error.value) : undefined,
    ),
    askAgain: () => void refetch(),
  };
}
