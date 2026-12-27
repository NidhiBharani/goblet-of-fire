import { computed } from 'vue';
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router';

export type AwaitingDiagnosis = 'counted-as-failures' | 'left-out';

const KEY = 'awaiting-diagnosis';

/**
 * How trials that are Failed: awaiting diagnosis count in the figures on a page (ADR-0011). The
 * choice is in the page's address and nowhere else, so a link keeps it.
 */
export function useAwaitingDiagnosis() {
  const route = useRoute();
  const router = useRouter();
  const choice = computed((): AwaitingDiagnosis =>
    route.query[KEY] === 'left-out' ? 'left-out' : 'counted-as-failures',
  );
  /** For the address of another page that should have the same choice. The default needs nothing. */
  const query = computed((): LocationQueryRaw => queryFor(choice.value));

  async function choose(value: AwaitingDiagnosis): Promise<void> {
    await router.replace({ query: { ...route.query, ...queryFor(value) } });
  }

  return { choice, query, choose };
}

/** The router leaves out what is undefined. */
function queryFor(choice: AwaitingDiagnosis): LocationQueryRaw {
  return { [KEY]: choice === 'left-out' ? choice : undefined };
}
